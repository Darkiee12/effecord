## Summary

<!-- Briefly describe what this PR changes and why. -->

## Checklist

- [ ] `bun run validate` passes (typecheck, lint, format, unit tests)
- [ ] `bun run test:types` passes (if changing public types or builders)
- [ ] Edge-safe subpaths (`interactions`, `rest`, `builders`, `model`, `util`) do not import Node-only or Gateway/Cache modules
- [ ] Documentation updated (if changing public APIs or behavior)
