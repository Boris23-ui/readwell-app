import fs from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { E2E_TMP_ROOT } from "./helpers/env.js";
import { removeDirWithRetries } from "./helpers/processTree.js";
import {
  buildApiServerOnce,
  buildBrowserExtensionIfNeeded,
  exportReadwellWebOnce,
  startApiServer,
  startLandingPageServer,
  startStaticDirServer,
  waitForHttpReady,
} from "./helpers/servers.js";

export default async function setup(
  project: TestProject,
): Promise<() => Promise<void>> {
  const stoppers: Array<() => Promise<void>> = [];

  removeDirWithRetries(E2E_TMP_ROOT);
  fs.mkdirSync(E2E_TMP_ROOT, { recursive: true });

  try {
    if (process.env.TEST_E2E_SKIP_BUILD !== "1") {
      buildApiServerOnce();
      buildBrowserExtensionIfNeeded(false);
    }

    let apiUrl = process.env.TEST_E2E_API_URL?.trim();
    if (apiUrl) {
      apiUrl = apiUrl.replace(/\/+$/, "");
      await waitForHttpReady(`${apiUrl}/api/healthz`, { timeoutMs: 30_000 });
    } else {
      const apiServer = await startApiServer();
      stoppers.push(apiServer.stop);
      apiUrl = apiServer.url;
    }
    process.env.TEST_E2E_API_URL = apiUrl;

    let webUrl = process.env.TEST_E2E_WEB_URL?.trim();
    if (webUrl) {
      webUrl = webUrl.replace(/\/+$/, "");
      await waitForHttpReady(webUrl, { timeoutMs: 45_000 });
    } else {
      const webExportDir = path.join(E2E_TMP_ROOT, "readwell-web");
      exportReadwellWebOnce(apiUrl, webExportDir);
      const webServer = await startStaticDirServer(webExportDir, {
        spaFallback: true,
      });
      stoppers.push(webServer.stop);
      webUrl = webServer.url;
    }
    process.env.TEST_E2E_WEB_URL = webUrl;

    let landingUrl = process.env.TEST_E2E_LANDING_URL?.trim();
    if (landingUrl) {
      landingUrl = landingUrl.replace(/\/+$/, "");
      await waitForHttpReady(landingUrl, { timeoutMs: 30_000 });
    } else {
      const landingServer = await startLandingPageServer({ appUrl: webUrl });
      stoppers.push(landingServer.stop);
      landingUrl = landingServer.url;
    }
    process.env.TEST_E2E_LANDING_URL = landingUrl;

    (project.provide as (key: string, value: unknown) => void)("e2eUrls", {
      apiUrl,
      webUrl,
      landingUrl,
    });
  } catch (err) {
    for (const stop of stoppers.reverse()) {
      await stop().catch(() => {});
    }
    removeDirWithRetries(E2E_TMP_ROOT);
    throw err;
  }

  return async () => {
    for (const stop of stoppers.reverse()) {
      await stop().catch(() => {});
    }
    removeDirWithRetries(E2E_TMP_ROOT);
  };
}
