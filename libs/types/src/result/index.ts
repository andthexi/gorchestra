export type Result<Value, Error> = { ok: true; value: Value } | { ok: false; error: Error }
