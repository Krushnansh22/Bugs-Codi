import json
import os
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .evidence import ROOT
from .source_activity import olostep_operation, source_activity

HOSTS = {"stvincentngp.edu.in", "www.stvincentngp.edu.in"}
SCHOLARSHIP_HOSTS = {"mahadbt.maharashtra.gov.in", "www.mahadbt.maharashtra.gov.in",
                     "mahadbt2.maharashtra.gov.in"}

GOVERNMENT_HOSTS = SCHOLARSHIP_HOSTS | {
    "myscheme.gov.in", "www.myscheme.gov.in", "india.gov.in", "www.india.gov.in",
    "scholarships.gov.in", "www.scholarships.gov.in",
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def setting(name, default=""):
    if name in os.environ:
        return os.environ[name]
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text().splitlines():
            key, sep, value = line.partition("=")
            if sep and key.strip() == name:
                return value.strip().strip("'\042")
    return default


def request(url, payload, token="", timeout=12):
    headers = {"Content-Type": "application/json", "User-Agent": "TruthEngine/1.0", "Accept": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = Request(url, json.dumps(payload).encode(), headers=headers)
    with build_opener(NoRedirect).open(req, timeout=timeout) as response:
        return json.loads(response.read(5 * 1024 * 1024 + 1))


def official_url(url, hosts=HOSTS):
    target = urlsplit(url.strip())
    if (target.scheme != "https" or target.hostname not in hosts
            or target.username or target.password or target.port not in (None, 443)
            or "\\" in url or any(char.isspace() for char in url.strip())):
        raise ValueError("Enter an HTTPS URL on an approved official domain.")
    return target._replace(fragment="").geturl()


def olostep(endpoint, payload, timeout=12):
    key = setting("OLOSTEP_API_KEY")
    url = payload.get("url_to_scrape")
    operation = olostep_operation(endpoint, url)
    if not key:
        source_activity(operation, "unavailable", url=url)
        raise ValueError("Olostep needs OLOSTEP_API_KEY in the server configuration.")
    source_activity(operation, "started", url=url)
    try:
        return request("https://api.olostep.com/v1/" + endpoint, payload, key, timeout)
    except (OSError, ValueError) as error:
        source_activity(operation, "unavailable", url=url)
        raise ValueError(f"Olostep {endpoint} request failed.") from error


def search_policy(query, *, hosts=HOSTS, limit=5, timeout=12):
    return search_official(f"SVPCET official policy {query}", hosts, limit, timeout)


def search_official(query, hosts, limit=2, timeout=8):
    data = olostep("searches", {
        "query": query, "limit": limit, "include_domains": sorted(hosts),
    }, **({"timeout": timeout} if timeout != 12 else {}))
    links = []
    for link in data.get("result", {}).get("links", []):
        try:
            url = official_url(link["url"], hosts)
        except (KeyError, ValueError, TypeError):
            continue
        links.append({"url": url, "title": link.get("title") or url})
    source_activity("search", "succeeded")
    return links[:limit]


def scrape_policy(url, hosts=HOSTS, *, timeout=12, refresh=False):
    url = official_url(url, hosts)
    payload = {"url_to_scrape": url, "formats": ["markdown"]}
    if refresh:
        payload["max_age"] = 0
    data = olostep("scrapes", payload, **({"timeout": timeout} if timeout != 12 else {}))
    operation = olostep_operation("scrapes", url)
    result = data.get("result") or data
    final_url = result.get("final_url") or data.get("final_url") or result.get("url") or data.get("url") or data.get("url_to_scrape")
    if not final_url:
        source_activity(operation, "unavailable", url=url)
        raise ValueError("Olostep did not report the page URL, so its origin could not be verified.")
    try:
        final_url = official_url(final_url, hosts)
    except ValueError:
        source_activity(operation, "unavailable", url=url)
        raise
    body = result.get("markdown_content") or data.get("markdown_content")
    if not isinstance(body, str) or not body.strip():
        source_activity(operation, "unavailable", url=url)
        raise ValueError("Olostep returned no readable text for this page.")
    source_activity(operation, "succeeded", url=final_url)
    return final_url, body, data.get("id")


def groq_key():
    return setting("GROQ_API_KEY")


def generate(provider, prompt, data, timeout=15):
    if provider == "groq":
        base = "https://api.groq.com/openai/v1"
        model = setting("GROQ_MODEL", "openai/gpt-oss-120b") or "openai/gpt-oss-120b"
        token = groq_key()
        if not token:
            raise ValueError("Add GROQ_API_KEY to the server's .env file to use Groq.")
    elif provider == "ollama":
        base = setting("OLLAMA_URL", "http://127.0.0.1:11434") + "/v1"
        model = setting("OLLAMA_MODEL", "qwen2.5:1.5b")
        token = ""
    else:
        base = setting("HOSTED_MODEL_URL")
        model = setting("HOSTED_MODEL_NAME")
        token = setting("HOSTED_MODEL_KEY")
        if not base or not model:
            raise ValueError("Configure HOSTED_MODEL_URL and HOSTED_MODEL_NAME.")
    payload = {
        "model": model, "temperature": 0, "max_tokens": 900,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": prompt},
                     {"role": "user", "content": json.dumps(data)}],
    }
    if provider == "groq":
        payload.pop("max_tokens")
        payload["max_completion_tokens"] = 1200
        if model.startswith("openai/gpt-oss-"):
            payload.update(reasoning_effort="low", reasoning_format="hidden")
    result = request(base.rstrip("/") + "/chat/completions", payload, token, timeout)
    return json.loads(result["choices"][0]["message"]["content"])
