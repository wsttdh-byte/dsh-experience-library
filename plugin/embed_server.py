#!/usr/bin/env python3
"""Local embedding helper for the DSH experience library.

Loads a BERT/BGE-style ONNX model once, then answers JSON-lines requests on
stdin:  {"id": 7, "texts": ["...", "..."]}
and writes back:
        {"id": 7, "dim": 384, "vectors": [[...], ...]}

Tokenizer is implemented here from tokenizer.json (WordPiece), so the plugin
does not depend on the `tokenizers` pip package — only numpy + onnxruntime.
"""
import json
import sys
import os
import numpy as np
import onnxruntime as ort


class WordPieceTokenizer:
    def __init__(self, tokenizer_json_path):
        with open(tokenizer_json_path, "r", encoding="utf-8") as f:
            data = json.load(f)
        model = data.get("model") or {}
        self.vocab = model.get("vocab") or {}
        if isinstance(self.vocab, list):
            self.vocab = {t: i for i, t in enumerate(self.vocab)}
        self.unk_token = model.get("unk_token", "[UNK]")
        self.unk_id = self.vocab.get(self.unk_token, 100)
        self.max_len = 512
        added = data.get("added_tokens") or []
        for t in added:
            tok = t.get("content")
            if tok is not None and tok not in self.vocab:
                self.vocab[tok] = int(t.get("id", len(self.vocab)))
        self.cls_id = self.vocab.get("[CLS]", 101)
        self.sep_id = self.vocab.get("[SEP]", 102)
        self.pad_id = self.vocab.get("[PAD]", 0)

    @staticmethod
    def _is_cjk(ch):
        code = ord(ch)
        return (0x4E00 <= code <= 0x9FFF) or (0x3400 <= code <= 0x4DBF) or (0xF900 <= code <= 0xFAFF)

    @staticmethod
    def _is_punct(ch):
        import unicodedata
        return unicodedata.category(ch).startswith("P") or ch in "~`!@#$%^&*()_-+={[}]|\\:;\"'<,>.?/"

    def basic_tokens(self, text):
        out = []
        buf = []
        def flush():
            if buf:
                out.append("".join(buf))
                buf.clear()
        for ch in text:
            if ch.strip() == "":
                flush()
                continue
            if self._is_cjk(ch) or self._is_punct(ch):
                flush()
                out.append(ch)
            else:
                buf.append(ch)
        flush()
        return out

    def wordpiece(self, token):
        if len(token) > 100:
            return [self.unk_id]
        start, end, ids = 0, len(token), []
        while start < end:
            matched = None
            for stop in range(end, start, -1):
                piece = token[start:stop]
                if start > 0:
                    piece = "##" + piece
                idx = self.vocab.get(piece)
                if idx is not None:
                    matched = (idx, stop)
                    break
            if matched is None:
                return [self.unk_id]
            idx, stop = matched
            ids.append(idx)
            start = stop
        return ids

    def encode(self, text, max_len=None):
        ids = [self.cls_id]
        for tok in self.basic_tokens(text):
            ids.extend(self.wordpiece(tok))
            if len(ids) >= self.max_len - 1:
                break
        ids.append(self.sep_id)
        if max_len:
            ids = ids[:max_len]
        return ids


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="dir with tokenizer.json and onnx/model_quantized.onnx")
    args = ap.parse_args()

    tok_path = os.path.join(args.model, "tokenizer.json")
    onnx_path = os.path.join(args.model, "onnx", "model_quantized.onnx")
    if not os.path.exists(onnx_path):
        onnx_path = os.path.join(args.model, "model_quantized.onnx")
    if not os.path.exists(tok_path) or not os.path.exists(onnx_path):
        print(json.dumps({"error": "model files missing"}), flush=True)
        sys.exit(2)

    tok = WordPieceTokenizer(tok_path)
    sess = ort.InferenceSession(onnx_path, providers=["CPUExecutionProvider"])
    in_names = [i.name for i in sess.get_inputs()]
    out_name = sess.get_outputs()[0].name

    dim = None
    print(json.dumps({"ready": True, "dim": None, "inputs": in_names}), flush=True)

    def embed(texts):
        nonlocal dim
        encs = [tok.encode(t or "") for t in texts]
        maxlen = min(256, max((len(e) for e in encs), default=8))
        n = len(encs)
        ids = np.full((n, maxlen), tok.pad_id, dtype=np.int64)
        mask = np.zeros((n, maxlen), dtype=np.int64)
        for i, e in enumerate(encs):
            k = min(len(e), maxlen)
            ids[i, :k] = e[:k]
            mask[i, :k] = 1
        feed = {}
        for name in in_names:
            if name == "input_ids":
                feed[name] = ids
            elif name == "attention_mask":
                feed[name] = mask
            elif name == "token_type_ids":
                feed[name] = np.zeros_like(ids)
            else:
                feed[name] = np.zeros_like(ids)
        out = sess.run([out_name], feed)[0]
        v = out[:, 0, :].astype(np.float32)
        norms = np.linalg.norm(v, axis=1, keepdims=True)
        v = v / np.maximum(norms, 1e-8)
        dim = int(v.shape[1])
        return v

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            texts = req.get("texts") or []
            vecs = embed(texts) if texts else []
            print(json.dumps({"id": req.get("id"), "dim": dim,
                              "vectors": [[round(float(x), 5) for x in row] for row in vecs]}), flush=True)
        except Exception as exc:  # keep the server alive
            print(json.dumps({"id": None, "error": str(exc)}), flush=True)


if __name__ == "__main__":
    main()
