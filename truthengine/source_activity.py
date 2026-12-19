"""Request-local source activity emitted by the actual lookup code."""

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
