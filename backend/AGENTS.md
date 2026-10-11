# Retained legacy backend

This Python runtime is not used by the root Next.js application, Dockerfile or npm tests.
Implement ordinary server changes in `lib/server/` and `app/api/`.
Change this directory only for an explicitly requested legacy task/parity requirement.
For that work, consult `backend/tests/test_app.py` and run
`python -m unittest backend.tests.test_app` in addition to the affected current-runtime checks.
