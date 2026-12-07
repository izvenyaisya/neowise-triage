import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, describe, it } from "node:test";
import { createTriageServer } from "../server.mjs";

describe("POST /api/triage", () => {
  let server;
  let url;

  before(async () => {
    server = createTriageServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    url = `http://127.0.0.1:${server.address().port}/api/triage`;
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    });
  });

  async function post(body, signal) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal,
    });
    return { status: response.status, data: await response.json() };
  }

  it("rejects malformed JSON, missing fields and non-text input", async () => {
    const inputs = [
      "", "{broken", "null", "[]", "42", "{}", '{"text":null}',
      '{"text":42}', '{"text":["hello"]}', '{"text":""}', '{"text":"   "}',
    ];
    for (const body of inputs) {
      assert.deepEqual(await post(body), {
        status: 400,
        data: { status: "invalid_input" },
      }, `body: ${body}`);
    }
  });

  for (const [text, topic] of [
    ["Когда доставка?", "delivery"],
    ["  Какая стоимость заказа?  ", "pricing"],
    ["Как с вами связаться?", "other"],
  ]) {
    it(`returns a ready draft for topic ${topic}`, async () => {
      const { status, data } = await post(JSON.stringify({ text }));
      assert.equal(status, 200);
      assert.deepEqual(Object.keys(data).sort(), ["draft", "status", "topic"]);
      assert.equal(data.status, "ready");
      assert.equal(data.topic, topic);
      assert.equal(typeof data.draft, "string");
      assert.ok(data.draft.trim().length > 0);
    });
  }

  const manual = { status: 200, data: { status: "manual_review", topic: null, draft: null } };

  for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    it(`routes ${marker} to manual review without a draft`, async () => {
      assert.deepEqual(await post(JSON.stringify({ text: marker })), manual);
    });
  }

  it("returns manual review before the slow provider finishes", async () => {
    // The mock takes 1,200 ms. Leave room above the 300 ms server deadline for HTTP.
    const result = await post(JSON.stringify({ text: "[timeout]" }), AbortSignal.timeout(1000));
    assert.deepEqual(result, manual);
  });
});
