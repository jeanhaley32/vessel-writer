# School mode scripts

An exercise in `script.json`:

    "exercises": {"stata_users": {
        "title": "Who is logged in", "order": 1, "requires": ["enter:stata"],
        "dir": "campus/stata_users",          # inside the sandbox project root
        "check": "stata_users.py",            # in SCHOOL_CHECKS_DIR, never in the student's folder
        "timeout": 20,
        "pass":  {"set": ["passed:stata_users"], "beats": [{"text": "Well done."}]},
        "fail":  {"beats": [{"text": "Not yet.\n{output}"}]},
        "error": {"beats": [{"text": "The proctor could not run that."}]}}}

The check runs with the exercise folder as its working directory and is fed to `python3 -` inside the sandbox. Exit 0 passes. `{output}` and `{attempts}` fill in the fail beats. Quests can need `passed:<id>`.

`"request": {"beats": [...]}` is the Registrar's reply to `request: <topic>`. Requests are appended to `requests.jsonl` beside the script.
