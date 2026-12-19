"""Request-local source activity emitted by the actual lookup code."""

import json
import logging
from queue import Queue
from threading import Thread

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

from contextvars import ContextVar

activity_sink = ContextVar("source_activity_sink", default=None)


def source_activity(operation, state, *, url=None, method=None):
    sink = activity_sink.get()
    if sink is not None:
        sink(dict(operation=operation, state=state, url=url, method=method))


def olostep_operation(endpoint, url):
    if endpoint == "searches":
        return "search"
    return "catalog" if url and url.endswith("/curriculum/catalog") else "scrape"


def activity_events(action, error_message):
    queue = Queue()

    def run():
        token = activity_sink.set(lambda event: queue.put({"type": "activity", "event": event}))
        try:
            queue.put({"type": "reply", "reply": action()})
        except HTTPException as error:
            queue.put({"type": "error", "status": error.status_code, "message": error.detail})
        except Exception:
            logging.getLogger(__name__).exception("Source lookup failed")
            queue.put({"type": "error", "message": error_message})
        finally:
            activity_sink.reset(token)
            queue.put(None)

    Thread(target=run, daemon=True).start()
    for message in iter(queue.get, None):
        yield json.dumps(message, ensure_ascii=False) + "\n"


def stream_activity(action, error_message):
    return StreamingResponse(activity_events(action, error_message), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
