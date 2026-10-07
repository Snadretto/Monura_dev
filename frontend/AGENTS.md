# Retained legacy frontend

This static frontend is not used by the root Next.js application or Dockerfile.
Implement ordinary UI changes in `components/`, `app/` and `lib/client/`.
Change this directory only for an explicitly requested legacy task/parity requirement.
The active application's assets are in `public/assets/`; Keycloak has its own theme assets.
