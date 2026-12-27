# Playwright reporting in Jenkins

After the [local example](../quickstart.md), configure the [reporter](../../packages/reporter/README.md) in your Playwright project. Make its packed tarball available to the build and install it through the project's lockfile. Use a dedicated trusted Unix agent with Node.js 24, the required browser binaries and their system libraries.

Store the ingestion key as a **Secret text** credential named `testpulse-project-key`. Set `TESTPULSE_API_URL` to the reachable HTTPS API origin in the job environment. Run this stage only on reviewed code in a trusted job. Do not share its agent with untrusted builds.

## Run the suite

Add the stage inside a Declarative Pipeline's `stages` block. The key is bound only during the test command. The shell passes it through the environment, without Groovy interpolation.

```groovy
stage('Playwright') {
  steps {
    sh 'npm ci'
    withCredentials([string(credentialsId: 'testpulse-project-key', variable: 'TESTPULSE_API_KEY')]) {
      sh 'TESTPULSE_REDACT_SECRETS=1 npx playwright test'
    }
  }
}
```

## Check the identity

This synthetic Jenkins environment produces the run ID `jenkins:shop/e2e:42`.

```json
{"JENKINS_URL":"https://jenkins.example.test/","JOB_NAME":"shop/e2e","BUILD_NUMBER":"42","BRANCH_NAME":"main","GIT_COMMIT":"abcdef0"}
```

For two shards, run the same command with `--shard=1/2` and `--shard=2/2` in separate parallel workspaces in the same build. Both need the same job name and build number. For separate downstream jobs, supply the same unique `TESTPULSE_RUN_ID` to both shards. Change it for every new run.

Open **Test Runs** and check the project, branch and final counts. A reporter warning can indicate incomplete delivery even if the Jenkins stage succeeds. Keep the Playwright exit status intact. If a run stays open, verify that every shard finished and that the agent could reach the API through your proxy. See [ingestion timeouts](../api/ingestion.md).
