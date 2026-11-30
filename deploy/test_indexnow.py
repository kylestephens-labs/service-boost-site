from contextlib import redirect_stdout
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import runpy
import subprocess
from unittest.mock import patch
from urllib.error import HTTPError
from tempfile import TemporaryDirectory
import unittest

from deploy import indexnow


class NotificationTest(unittest.TestCase):
    def test_only_changed_live_pages_and_retry_after_failure(self):
        base = indexnow.ORIGIN
        key = indexnow.KEY_FILE.read_text().strip()
        urls = [base + '/', base + '/smart-home']
        replies = {base + '/' + key + '.txt': key.encode(),
                   base + '/sitemap.xml': ('<urlset>' + ''.join(
                       '<url><loc>' + url + '</loc></url>' for url in urls) + '</urlset>').encode(),
                   **{url: f'<link rel="canonical" href="{url}">'.encode() for url in urls}}
        batches = []
        status = 202

        def fake_open(request, timeout):
            if isinstance(request, str):
                response = BytesIO(replies[request])
                response.geturl = lambda: request
                response.status = 200
            else:
                self.assertEqual(request.full_url, 'https://api.indexnow.org/indexnow')
                batches.append(json.loads(request.data)['urlList'])
                if status == 503:
                    raise HTTPError(request.full_url, status, 'unavailable', {}, None)
                response = BytesIO()
                response.status = status
            return response

        entry = Path(indexnow.__file__).resolve()
        with TemporaryDirectory() as folder, patch('urllib.request.urlopen', fake_open):
            remote = Path(folder) / 'state.git'
            subprocess.run(['git', 'init', '--bare', '-q', str(remote)], check=True)

            def deploy():
                with TemporaryDirectory(dir=folder) as runner:
                    subprocess.run(['git', 'init', '-q', runner], check=True)
                    subprocess.run(['git', '-C', runner, 'remote', 'add', 'origin', str(remote)], check=True)
                    previous_dir = os.getcwd()
                    try:
                        os.chdir(runner)
                        with redirect_stdout(StringIO()) as log:
                            runpy.run_path(str(entry), run_name='__main__')
                        return log.getvalue()
                    finally:
                        os.chdir(previous_dir)

            def snapshot():
                return subprocess.check_output(['git', '-C', str(remote), 'rev-parse', indexnow.STATE_REF])

            self.assertIn('first production snapshot', deploy())
            baseline = snapshot()
            self.assertIn('no new or changed', deploy())
            self.assertEqual(snapshot(), baseline)
            self.assertEqual(batches, [])
            replies[urls[1]] += b'<p>Updated service</p>'
            status = 503
            with self.assertRaises(HTTPError):
                deploy()
            self.assertEqual(snapshot(), baseline)
            status = 202
            self.assertIn('IndexNow HTTP 202 for 1 URLs', deploy())
            self.assertNotEqual(snapshot(), baseline)
            self.assertIn('no new or changed', deploy())
            self.assertEqual(batches, [[urls[1]], [urls[1]]])

    def test_canonical_mismatch_stops_the_scan(self):
        with self.assertRaisesRegex(ValueError, 'self-canonical'):
            indexnow.page_hashes(b'<urlset><url><loc>https://www.serviceboost.co/</loc></url></urlset>',
                                 lambda _: b'<link rel="canonical" href="https://example.org/">')

    def test_foreign_url_rejected_before_fetch(self):
        with self.assertRaises(ValueError):
            indexnow.page_hashes(b'<urlset><url><loc>https://example.org/</loc></url></urlset>',
                                 lambda _: self.fail('foreign URL fetched'))
