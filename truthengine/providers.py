import json
import os
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .evidence import ROOT

HOSTS = {"stvincentngp.edu.in", "www.stvincentngp.edu.in"}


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
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = Request(url, json.dumps(payload).encode(), headers=headers)
    with build_opener(NoRedirect).open(req, timeout=timeout) as response:
        return json.loads(response.read(5 * 1024 * 1024 + 1))


def official_url(url):
    target = urlsplit(url.strip())
    if (target.scheme != "https" or target.hostname not in HOSTS
            or target.username or target.password or target.port not in (None, 443)
            or "\\" in url or any(char.isspace() for char in url.strip())):
        raise ValueError("Enter an HTTPS URL on the official Pallotti College domain.")
    return target._replace(fragment="").geturl()


def olostep(endpoint, payload):
    key = setting("OLOSTEP_API_KEY")
    if not key:
        raise ValueError("Olostep needs OLOSTEP_API_KEY in the server configuration.")
    try:
        return request("https://api.olostep.com/v1/" + endpoint, payload, key)
    except (OSError, ValueError) as error:
        raise ValueError(f"Olostep {endpoint} request failed.") from error


def search_policy(query):
    data = olostep("searches", {
        "query": f"site:stvincentngp.edu.in SVPCET official policy {query}", "limit": 5, "include_domains": sorted(HOSTS),
    })
    links = []
    for link in data.get("result", {}).get("links", []):
        try:
            url = official_url(link["url"])
        except (KeyError, ValueError, TypeError):
            continue
        links.append({"url": url, "title": link.get("title") or url})
    return links[:5]


def scrape_policy(url):
    url = official_url(url)
    data = olostep("scrapes", {"url_to_scrape": url, "formats": ["markdown"]})
    result = data.get("result") or data
    final_url = result.get("url") or result.get("final_url") or data.get("url") or data.get("url_to_scrape")
    if not final_url:
        raise ValueError("Olostep did not report the page URL, so its origin could not be verified.")
    final_url = official_url(final_url)
    body = result.get("markdown_content") or data.get("markdown_content")
    if not isinstance(body, str) or not body.strip():
        raise ValueError("Olostep returned no readable text for this page.")
    return final_url, body, data.get("id")


def groq_key():
    return setting("GROQ_API_KEY")


def generate(provider, prompt, data, timeout=15):
    if provider == "groq":
        base = "https://api.groq.com/openai/v1"
        model = setting("GROQ_MODEL", "llama-3.3-70b-versatile") or "llama-3.3-70b-versatile"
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
    result = request(base.rstrip("/") + "/chat/completions", {
        "model": model, "temperature": 0, "max_tokens": 900,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": prompt},
                     {"role": "user", "content": json.dumps(data)}],
    }, token, timeout)
    return json.loads(result["choices"][0]["message"]["content"])
