"""What the activity rail takes out of the text it shows. Every value here is made up.

    .venv/bin/python -m unittest discover -s tests -p 'test_redact.py'
"""
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

try:
    from extensions.transcript import redact
except ImportError:          # no fastapi on this interpreter
    redact = None


@unittest.skipIf(redact is None, "needs the app's dependencies (run with .venv/bin/python)")
class RedactTest(unittest.TestCase):
    def test_a_secrets_name_inside_a_longer_one(self):
        for line in ("DB_PASSWORD=zzfake ./deploy.sh", "PGPASSWORD=zzfake psql", "export GITHUB_TOKEN=zzfake",
                     "AWS_SECRET_ACCESS_KEY=zzfake/abc", '{"access_token": "zzfake"}', "client_secret=zzfake",
                     "export ANTHROPIC_API_KEY=zzfake", "secretKey: zzfake", "apiKeyValue = 'zzfake'", "TOKEN2=zzfake",
                     "AUTH_TOKENS=zzfake,zzfake", 'passwords: ["zzfake"]', "password=hunter2", "the password is zzfake"):
            shown = redact(line)
            self.assertIn("[redacted]", shown, line)
            self.assertNotRegex(shown, "zzfake|hunter2", line)

    def test_a_key_and_a_name_with_its_password(self):
        for line, left in (("echo sk-zzfake0123456789abcd done", "echo [redacted] done"),
                           ("printf vwp_zz-fake_0123456789abcdef > ada.txt", "printf [redacted] > ada.txt"),
                           ("redis://u:zz://fake@h.test", "[redacted]"),
                           ("OPENAI=sk-proj-zzfake_0123456789", "OPENAI=[redacted]"),
                           ("curl -u admin:zzfake http://x.test", "curl [redacted] http://x.test"),
                           ("curl -su admin:zzfake x.test", "curl [redacted] x.test"),
                           ("curl --user=admin:zzfake x.test", "curl [redacted] x.test"),
                           ('curl -u "admin:zz fake" x.test', "curl [redacted] x.test"),
                           ("curl -uadmin:zzfake x.test", "curl [redacted] x.test")):
            self.assertEqual(redact(line), left)

    def test_ordinary_words_are_left_alone(self):
        for line in ("load the tokenizer first", "input_tokens: 512, output_tokens: 20", '{"max_tokens": 4096}',
                     "these tokens are cheap", "ask the secretary", "a task-scheduler-for-the-nightly-run",
                     "sort -u names.txt", "docker run -u 1000:1000 image", "date -u +%H:%M", "git push -u origin HEAD:main",
                     "python -u app.py", "scan -u http://x.test"):
            self.assertEqual(redact(line), line)

    def test_a_long_line_does_not_take_long(self):
        for piece in ("a", "a-", "a.", "tokens ", "tokens: ", "tokenizer ", "a://b:", " -u x", " -u \"", "-", " ",
                      "sk-", "a_b.", "token" + " " * 50):
            line = (piece * 100_000)[:100_000]
            started = time.perf_counter()
            redact(line)
            self.assertLess(time.perf_counter() - started, 1.0, repr(piece))


if __name__ == "__main__":
    unittest.main()
