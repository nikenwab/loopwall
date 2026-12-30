# Releasing

1. Change the number in `VERSION`, commit, and push.
2. `git tag v2.1.0 && git push origin v2.1.0` (use the same number).
3. GitHub builds and tests it, then makes a **draft** release. Download the `.exe`, try it on Windows, then press **Publish**.

## Turning on code signing (once)

[SignPath Foundation](https://signpath.org) signs open-source projects for free. They ask for a project that is already released, so publish one unsigned version first.

1. Turn on two-factor sign-in for GitHub.
2. Apply at <https://signpath.org/apply>. The code signing policy they look for is in the README; replace `OWNER` there with your GitHub name.
3. Once accepted, set the enforced product name in SignPath to `Loopwall`, and connect the repository.
4. In the repository's **Settings > Secrets and variables > Actions**, add the secret `SIGNPATH_API_TOKEN` and the variables
   `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG` and `SIGNPATH_POLICY_SLUG`.

From then on each tagged release waits for you to approve its signature in SignPath.
