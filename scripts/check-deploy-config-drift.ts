/**
 * Deploy-config drift guard.
 *
 * GCP deploy config got fixed 10+ times across CI / staging / preview / job
 * workflows — including an explicit "sync deploy config between CI and manual
 * workflow" (#c7c1ab7c). The shared constants (VPC connector, Artifact Registry
 * image, region/project secrets) are duplicated inline in every workflow, so any
 * one of them can silently drift.
 *
 * This guard makes `.github/deploy-config.json` the single declared source of
 * truth and asserts every deploy workflow uses those exact values — connector,
 * AR image, and region/project via the canonical secrets (never a hardcoded
 * region). It's read-only over the YAML (zero deploy risk, fully local) — it
 * does NOT rewrite the deploy commands. See docs/DEPLOY_CONFIG.md.
 *
 * Usage: tsx scripts/check-deploy-config-drift.ts
 */

import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const WF_DIR = path.join(ROOT, '.github/workflows');
const CONFIG = JSON.parse(
  fs.readFileSync(path.join(ROOT, '.github/deploy-config.json'), 'utf8')
) as {
  vpcConnector: string;
  artifactRegistry: string;
  regionSecret: string;
  projectSecret: string;
  llm: {
    provider: string;
    model: string;
    baseUrl: string;
    productionEmbeddingBaseUrl: string;
    productionEmbeddingSecret: string;
    productionEmbeddingSecretVersion: number;
    productionChat: {
      model: string;
      baseUrl: string;
      secret: string;
      secretVersion: number;
      transport: string;
      tokenLimitMode: string;
      reasoningEffort?: string;
    };
  };
};

/**
 * True when `setting` appears as a whole token on a deploy line — never as a
 * prefix of a longer value, and never inside a comment. Both the canonical-LLM
 * and isolated-chat checks go through this, so neither half can quietly be
 * weaker than the other.
 */
function hasExactSetting(text: string, setting: string): boolean {
  return text
    .split('\n')
    .filter((line) => /^\s*--set-(env-vars|secrets)=/.test(line))
    .some((line) => line.split(/[|,"]/).includes(setting));
}

// Hardcoded GCP region literals that should come from the secret instead.
const HARDCODED_REGION =
  /--region[=\s]+["']?(us|europe|asia|northamerica|southamerica|australia)-[a-z]+\d/;

function main() {
  const errors: string[] = [];
  const files = fs
    .readdirSync(WF_DIR)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => path.join(WF_DIR, f))
    .filter((f) => /gcloud run|docker\.pkg\.dev/.test(fs.readFileSync(f, 'utf8')));

  if (files.length === 0) {
    console.error('❌ No deploy workflows found — has the deploy pipeline moved?');
    process.exit(1);
  }

  for (const file of files) {
    const rel = '.github/workflows/' + path.basename(file);
    const text = fs.readFileSync(file, 'utf8');

    // VPC connector name must match canonical wherever a connector is referenced.
    for (const m of text.matchAll(/connectors\/([A-Za-z0-9-]+)/g)) {
      if (m[1] !== CONFIG.vpcConnector) {
        errors.push(`${rel}: VPC connector "${m[1]}" ≠ canonical "${CONFIG.vpcConnector}"`);
      }
    }
    // Artifact Registry image path must match canonical.
    for (const m of text.matchAll(/docker\.pkg\.dev\/[^/\s]+\/([A-Za-z0-9-]+\/[A-Za-z0-9-]+)/g)) {
      if (m[1] !== CONFIG.artifactRegistry) {
        errors.push(`${rel}: AR image "${m[1]}" ≠ canonical "${CONFIG.artifactRegistry}"`);
      }
    }
    // Region/project must come from the canonical secrets, not hardcoded.
    const hr = text.match(HARDCODED_REGION);
    if (hr) {
      errors.push(
        `${rel}: hardcoded region in "${hr[0].trim()}" — use \${{ secrets.${CONFIG.regionSecret} }}`
      );
    }
  }

  // Keep legacy settings explicit; production preserves its existing embedding
  // endpoint while chat is bound separately below. Staging is unchanged.
  for (const workflowName of ['ci.yml', 'deploy-staging.yml']) {
    const workflowPath = path.join(WF_DIR, workflowName);
    const text = fs.readFileSync(workflowPath, 'utf8');
    const expected = [
      `LLM_PROVIDER=${CONFIG.llm.provider}`,
      `OPENAI_MODEL=${CONFIG.llm.model}`,
      `OPENAI_BASE_URL=${workflowName === 'ci.yml' ? CONFIG.llm.productionEmbeddingBaseUrl : CONFIG.llm.baseUrl}`,
    ];
    for (const setting of expected) {
      // Exact token, not substring. `text.includes()` accepted anything with
      // the canonical value as a PREFIX, so appending to it sailed through:
      // OPENAI_BASE_URL=https://api.openai.com/v1-evil.example passed this
      // gate while pointing production somewhere else entirely. The chat block
      // below already used the strict check; this half never did, and no proof
      // had probed it because the old seed replaced the whole URL rather than
      // extending it.
      if (!hasExactSetting(text, setting)) {
        errors.push(`${workflowName}: missing canonical LLM setting "${setting}"`);
      }
    }
    for (const key of ['LLM_PROVIDER', 'OPENAI_MODEL', 'OPENAI_BASE_URL']) {
      const values = [...text.matchAll(new RegExp(`${key}=([^|,\\s"]+)`, 'g'))].map(
        (match) => match[1]
      );
      if (new Set(values).size > 1) {
        errors.push(`${workflowName}: ${key} has conflicting deploy values`);
      }
    }
  }

  const productionWorkflowPath = path.join(WF_DIR, 'ci.yml');
  const productionWorkflow = fs.readFileSync(productionWorkflowPath, 'utf8');
  const chat = CONFIG.llm.productionChat;
  for (const setting of [
    `OPENAI_CHAT_MODEL=${chat.model}`,
    `OPENAI_CHAT_BASE_URL=${chat.baseUrl}`,
    `OPENAI_CHAT_TRANSPORT=${chat.transport}`,
    `OPENAI_CHAT_TOKEN_LIMIT_MODE=${chat.tokenLimitMode}`,
    ...(chat.reasoningEffort === undefined
      ? []
      : [`OPENAI_CHAT_REASONING_EFFORT=${chat.reasoningEffort}`]),
    `OPENAI_CHAT_API_KEY=${chat.secret}:${chat.secretVersion}`,
    `OPENAI_API_KEY=${CONFIG.llm.productionEmbeddingSecret}:${CONFIG.llm.productionEmbeddingSecretVersion}`,
  ]) {
    if (!hasExactSetting(productionWorkflow, setting)) {
      errors.push(`ci.yml: missing canonical isolated chat/embedding setting "${setting}"`);
    }
  }
  if (
    chat.reasoningEffort === undefined &&
    productionWorkflow
      .split('\n')
      .some(
        (line) => /^\s*--set-env-vars=/.test(line) && line.includes('OPENAI_CHAT_REASONING_EFFORT=')
      )
  ) {
    errors.push('ci.yml: unexpected isolated chat/embedding reasoning setting');
  }
  const provenanceRequirements: Array<[RegExp, string]> = [
    [/attestations:\s*write/, 'grant attestations: write'],
    [/uses:\s*actions\/attest@[a-f0-9]{40}/, 'pin and invoke actions/attest'],
    [
      /PUSH_OUTPUT=\$\(docker push "\$\{IMAGE\}:\$\{SHA\}" 2>&1\)/,
      'capture the immutable digest returned by the SHA-tagged registry push',
    ],
    [/digest: \(sha256:\[a-f0-9\]\{64\}\)/, 'validate and extract the pushed sha256 digest'],
    [/gh attestation verify/, 'verify signed provenance before deployment'],
    [/--source-digest\s+"\$GITHUB_SHA"/, 'bind provenance to the source commit'],
    [/--signer-workflow/, 'bind provenance to the production workflow'],
  ];
  for (const [pattern, expectation] of provenanceRequirements) {
    if (!pattern.test(productionWorkflow)) {
      errors.push(`.github/workflows/ci.yml: production release must ${expectation}`);
    }
  }
  const digestImageUses = productionWorkflow.match(/--image="\$IMAGE_REF"/g)?.length ?? 0;
  if (digestImageUses < 2) {
    errors.push(
      '.github/workflows/ci.yml: migrations and Cloud Run deploy must both use the verified IMAGE_REF digest'
    );
  }

  const imagePolicy = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/ci/production-image-policy.mjs')],
    {
      encoding: 'utf8',
    }
  );
  if (imagePolicy.status !== 0) {
    errors.push(`production image policy failed: ${imagePolicy.stderr.trim()}`);
  }

  if (errors.length > 0) {
    console.error('\n❌ Deploy-config drift detected:\n');
    for (const e of errors) console.error('   ' + e);
    console.error(
      `\nAll deploy workflows must match .github/deploy-config.json. ` +
        `Update the canonical value + every workflow together. See docs/DEPLOY_CONFIG.md.\n`
    );
    process.exit(1);
  }
  console.log(
    `✅ Deploy config and production provenance consistent across ${files.length} workflow(s).`
  );
}

main();
