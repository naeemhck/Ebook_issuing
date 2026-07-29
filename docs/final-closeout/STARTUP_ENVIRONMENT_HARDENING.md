# Startup Environment Hardening

[Back to the documentation index](../../README.md)

The production portal loads its approved environment deterministically from the production application directory. Startup does not depend on a parent shell's current directory or stale inherited feature values.

The startup wrapper establishes the intended working directory and environment source before starting the single portal service. Validation confirmed that stale parent values did not override production configuration and that the protected environment file remained unchanged.

Operational verification should confirm:

- the expected managed environment source;
- the approved feature-flag matrix;
- one portal process tree;
- only expected service listeners;
- no test runner, test server, or expiry scheduler;
- healthy database and protected-content connectivity.

No environment values are published in this documentation.
