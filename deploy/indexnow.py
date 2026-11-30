"""Notify IndexNow about changed HTML on the public production sitemap."""
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from xml.etree import ElementTree

HOST = 'www.serviceboost.co'
ORIGIN = 'https://' + HOST
KEY_FILE = Path(__file__).with_name('indexnow-key.txt')
STATE_REF = 'refs/notes/indexnow-live'


def fetch(url):
    with urlopen(url, timeout=20) as response:
        if response.geturl() != url or response.status != 200:
            raise ValueError('Unexpected response for ' + url)
        return response.read()


class CanonicalLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'link' and 'canonical' in (attrs.get('rel') or '').lower().split():
            self.urls.append(attrs.get('href'))


def page_hashes(sitemap, fetch_page):
    pages = {}
    for loc in ElementTree.fromstring(sitemap).findall('{*}url/{*}loc'):
        url = loc.text or ''
        if not re.fullmatch(re.escape(ORIGIN) + r'/(?:[a-z0-9-]+)?', url):
            raise ValueError('Unexpected production sitemap URL: ' + url)
        body = fetch_page(url)
        links = CanonicalLinks()
        links.feed(body.decode('utf-8'))
        links.close()
        if links.urls != [url]:
            raise ValueError('Expected a self-canonical page at ' + url)
        pages[url] = sha256(body).hexdigest()
    if not pages:
        raise ValueError('Empty production sitemap')
    return pages


def notify(urls, key):
    payload = json.dumps(dict(host=HOST, key=key, urlList=urls)).encode()
    request = Request('https://api.indexnow.org/indexnow', data=payload,
                      headers={'Content-Type': 'application/json'})
    with urlopen(request, timeout=30) as response:
        if response.status not in (200, 202):
            raise ValueError('Unexpected IndexNow status: ' + str(response.status))
        print(f'IndexNow HTTP {response.status} for {len(urls)} URLs')


def sync(fetch_url, send, state):
    key = KEY_FILE.read_text().strip()
    if fetch_url(f'{ORIGIN}/{key}.txt').decode().strip() != key:
        raise ValueError('Production does not serve the ownership key')
    current = page_hashes(fetch_url(ORIGIN + '/sitemap.xml'), fetch_url)
    previous = json.loads(state.read_text()) if state.exists() else None
    changed = [url for url, digest in current.items() if previous is not None and previous.get(url) != digest]
    if changed:
        send(changed, key)
    elif previous is None:
        print('IndexNow skipped: establishing the first production snapshot.')
    else:
        print('IndexNow skipped: no new or changed canonical pages.')
    if current != previous:
        state.write_text(json.dumps(current, sort_keys=True))
    return current != previous


def sync_repository(fetch_url=fetch, send=notify):
    # One stable note holds the snapshot across runs, independent of the event ref.
    # Notes pushes do not create deployable branches. Never force a remote update.
    def git(*args, **kwargs):
        return subprocess.run(['git', *args], text=True, check=True, **kwargs)

    anchor = git('hash-object', '-w', '--stdin', input='Service Boost IndexNow snapshot v1',
                 capture_output=True).stdout.strip()
    with TemporaryDirectory() as folder:
        state = Path(folder) / 'pages.json'
        try:
            git('ls-remote', '--exit-code', 'origin', STATE_REF, stdout=subprocess.DEVNULL)
        except subprocess.CalledProcessError as error:
            if error.returncode != 2:  # Only an absent ref may initialize a baseline.
                raise
        else:
            git('fetch', '--no-tags', 'origin', STATE_REF)
            git('update-ref', STATE_REF, 'FETCH_HEAD')
            state.write_text(git('notes', '--ref=' + STATE_REF, 'show', anchor,
                                 capture_output=True).stdout)
        if sync(fetch_url, send, state):
            git('-c', 'user.name=IndexNow', '-c', 'user.email=github-actions[bot]@users.noreply.github.com',
                'notes', '--ref=' + STATE_REF, 'add', '-f', '-F', str(state), anchor)
            git('push', 'origin', STATE_REF + ':' + STATE_REF)
            print('IndexNow production snapshot saved.')


if __name__ == '__main__':
    sync_repository()
