## Summary

<!-- Describe what this change does and why. -->

## Validation

- [ ] `dotnet test PrCompanion.sln -c Release --nologo`
- [ ] `node --test tests`
- [ ] Checked that no tokens or secrets are logged, persisted, or sent to WebView2
- [ ] Checked that untrusted PR strings use `textContent` (`h()`), not `innerHTML`
