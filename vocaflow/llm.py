"""Protocol-specific payloads and incremental SSE decoding."""
import json
import time
from urllib.parse import quote
from .proxy import fetch

PROTOCOLS = ("openai-chat", "openai-responses", "anthropic", "gemini")


def auth(p):
    key = p["key"]
    if p["protocol"] == "anthropic":
        return {"x-api-key": key, "anthropic-version": "2023-06-01"}
    if p["protocol"] == "gemini":
        return {"x-goog-api-key": key}
    return {"Authorization": "Bearer " + key} if key else {}


def payload(protocol, model, system, messages, temp, stream, max_tokens=None, extras=None):
    body = dict(model=model, temperature=temp, stream=stream)
    if extras:
        body.update(extras)
    if protocol == "openai-chat":
        if max_tokens:
            body["max_tokens"] = max_tokens
        return "/chat/completions", dict(body, messages=[dict(role="system", content=system), *messages])
    if protocol == "openai-responses":
        if max_tokens:
            body["max_output_tokens"] = max_tokens
        return "/responses", dict(body, instructions=system, input=messages)
    if protocol == "anthropic":
        return "/v1/messages", dict(body, max_tokens=max_tokens or 1400, system=system, messages=messages)
    if protocol == "gemini":
        method = "streamGenerateContent?alt=sse" if stream else "generateContent"
        name = quote(model.removeprefix("models/"), safe="")
        gen_cfg = {"temperature": temp}
        if max_tokens:
            gen_cfg["maxOutputTokens"] = max_tokens
        return f"/v1beta/models/{name}:{method}", {
            "systemInstruction": {"parts": [{"text": system}]},
            "generationConfig": gen_cfg,
            "contents": [{"role": "model" if m["role"] == "assistant" else "user",
                          "parts": [{"text": m["content"]}]} for m in messages]}
    raise ValueError("Unsupported protocol.")


def extract(protocol, data, stream):
    if "error" in data or data.get("type") in ("error", "response.failed"):
        raise ValueError("Provider reported a generation error. Check model settings.")
    if protocol == "openai-chat":
        return (data.get("choices") or [{}])[0].get("delta" if stream else "message", {}).get("content") or ""
    if protocol == "openai-responses":
        if stream:
            return data.get("delta", "") if data.get("type") == "response.output_text.delta" else ""
        return data.get("output_text") or "".join(
            c.get("text", "") for item in data.get("output", []) for c in item.get("content", []))
    if protocol == "anthropic":
        if stream:
            return data["delta"].get("text", "") if data.get("type") == "content_block_delta" else ""
        return "".join(c.get("text", "") for c in data["content"])
    content = (data.get("candidates") or [{}])[0].get("content", {})
    return "".join(c.get("text", "") for c in content.get("parts", []) if not c.get("thought"))


def events(response):
    lines = []
    for raw in response:
        line = raw.decode().rstrip("\r\n")
        if line.startswith("data:"):
            lines.append(line[5:].lstrip())
        elif not line and lines:
            data = "\n".join(lines)
            if data == "[DONE]":
                return
            yield json.loads(data)
            lines.clear()
    if lines and lines != ["[DONE]"]:
        yield json.loads("\n".join(lines))


def generate(p, settings, model, system, messages, stream=True, temp=0.7, timeout=60,
             max_tokens=None, extras=None):
    protocol = p["protocol"]
    path, body = payload(protocol, model, system, messages, temp, stream,
                         max_tokens=max_tokens, extras=extras)
    headers = {"Content-Type": "application/json", **auth(p)}
    seen = False
    with fetch(p, settings, path, json.dumps(body).encode(), headers, timeout) as res:
        for data in (events(res) if stream else [json.load(res)]):
            text = extract(protocol, data, stream)
            if text:
                seen = True
                yield text
    if not seen:
        raise ValueError("No text from provider. Check protocol, model and streaming support.")


def models(p, settings):
    path = {"gemini": "/v1beta/models", "anthropic": "/v1/models"}.get(p["protocol"], "/models")
    with fetch(p, settings, path, headers=auth(p), timeout=15) as res:
        obj = json.load(res)
    return [str(m.get("id") or m.get("name", "")).removeprefix("models/")
            for m in obj.get("data", obj.get("models", []))]


def test_connection(p, settings):
    start = time.monotonic()
    preview = "".join(generate(p, settings, p["model"], "Keep it short.",
                               [dict(role="user", content="Say hello in five words.")],
                               stream=False, timeout=20))
    return dict(ms=round((time.monotonic() - start) * 1000), preview=preview[:180])
