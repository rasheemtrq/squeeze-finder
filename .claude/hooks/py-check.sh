#!/bin/bash
# After Claude edits a Python file: flag real errors (pyflakes + syntax, not style; most of the
# repo is not ruff-formatted) and, for src/ or tests/, run the suite. Exit 2 hands the output back to Claude.
f=$(jq -r '.tool_input.file_path // empty')
[[ "$f" == *.py ]] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 0
out=$(.venv/bin/ruff check -q --select F,E9 --ignore F401,F841 "$f" 2>&1) || { echo "$out" >&2; exit 2; }
[[ "$f" == "$CLAUDE_PROJECT_DIR"/src/* || "$f" == "$CLAUDE_PROJECT_DIR"/tests/* ]] || exit 0
out=$(.venv/bin/python -m pytest -q -x tests 2>&1) || { echo "$out" | tail -30 >&2; exit 2; }
exit 0
