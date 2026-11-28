# The desktop save barrier: `flushChanges` / `acknowledgeWriteError`

Fontra Pak (the desktop shell) needs to know, before closing a project view,
that every edit the user made has actually reached disk — not just that the
`FontHandler`'s write queue is empty, but that a backend with its own
buffering (like the built-in `.fontra` backend's delayed write scheduler)
has flushed too, and that no write failed silently.

This is a **save-to-files guarantee under normal OS semantics**, not a
power-loss/fsync guarantee.

## The optional backend flush contract

A backend needs no extra method if it writes synchronously and has no
internal buffering. A buffering backend exposes:

```python
def flush(self) -> None: ...
# or
async def flush(self) -> None: ...
```

`FontHandler.flushChanges()` calls it if present (`getattr(self.backend,
"flush", None)`), awaiting the result if it's awaitable. The built-in
`FontraBackend` (`src/fontra/backends/fontra.py`) already has a synchronous
`flush()` that drains its `Scheduler`.

If a backend's `flush()` raises, `flushChanges()` raises too: a fatal writer
error is never turned into a successful acknowledgment. `Scheduler.flush()`
also leaves a failed callable in its `scheduledCallables` dict (rather than
clearing it), so a repeated `flushChanges()` call surfaces the same disk
failure again instead of declaring an empty queue saved.

## `flushChanges(*, connection=None) -> dict`

1. Awaits `finishWriting()` (drains `FontHandler`'s own write queue; raises
   the same error `processWrites()` recorded, if any).
2. Calls the backend's optional `flush()`.
3. Returns `{ok, writeErrorSerial, error}`.

`ok` is `True` only when the connection has acknowledged the current
`writeErrorSerial` (see below) — not merely when the queue is currently
empty. Without a `connection` (e.g. a server-side flush with no client to
ask), `ok` reflects whether _any_ write error has ever been reported
(`writeErrorSerial == 0`).

## Write-error serials

`FontHandler._processWritesOneCycle()`'s existing revert-and-notify branch
(a write failed, the connection was told, the edit was reverted) and its
no-connection branch (which re-raises) both increment
`FontHandler._writeErrorSerial` and record `_lastWriteError` first. This
serial is per-handler, not per-connection: any client can see that _a_
write failed.

`acknowledgeWriteError(serial, *, connection)` records, per connection, that
it has seen and explained a failure up to `serial`. It rejects a
negative/non-integer/future serial. It never retries the write or deletes
the error evidence — a later failure gets a new, larger serial and blocks
`flushChanges()` again for every connection, acknowledged or not.

The desktop close flow (Task 16) uses this to offer "Keep Open" or, only
after explaining that the edit was reverted, "Close Anyway" (which
acknowledges that serial and retries the flush).
