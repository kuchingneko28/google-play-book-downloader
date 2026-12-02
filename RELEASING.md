# Releasing

1. Bump the version in `package.json`.
2. Run the full local checks:

   ```bash
   bun install --frozen-lockfile
   bun run check
   ```

3. Commit the version bump and push `main`.
4. Create an annotated tag that matches `package.json` exactly:

   ```bash
   git tag -a v2.3.2 -m "v2.3.2"
   git push origin v2.3.2
   ```

5. The `libgourou` workflow runs `verify` first. It runs the test suite and, for tags, rejects a tag that does not match `package.json`.
6. The Linux and Windows jobs build both app bundles and smoke-test the extracted binaries. The `release` job publishes:

   - `playbook-linux-x64.zip`
   - `playbook-windows-x64.zip`
   - `libgourou-linux-x64.zip`
   - `libgourou-windows-x64.zip`
   - `SHA256SUMS.txt`

7. Check the release page and workflow run. If a release is bad, delete the tag/release before retagging:

   ```bash
   gh release delete v2.3.2 --yes
   git push --delete origin v2.3.2
   git tag -d v2.3.2
   ```
