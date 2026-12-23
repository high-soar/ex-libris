import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import capacitorConfig from "../capacitor.config";

const repoRoot = process.cwd();

describe("Android build, Capacitor & Remote Agent governance invariants", () => {
  it("capacitor.config.ts が正しい appId と CapacitorHttp.enabled: false を保持していること", () => {
    expect(capacitorConfig.appId).toBe("com.highsoar.exlibris");
    expect(capacitorConfig.appName).toBe("ExLibris");
    expect(capacitorConfig.webDir).toBe("dist");
    expect(capacitorConfig.plugins?.CapacitorHttp?.enabled).toBe(false);
  });

  it("capacitor.config.ts が Android 15/16 Edge-to-Edge マージン調整と黒背景色を設定していること", () => {
    expect(capacitorConfig.backgroundColor).toBe("#000000");
    expect(capacitorConfig.android?.backgroundColor).toBe("#000000");
    expect(capacitorConfig.android?.adjustMarginsForEdgeToEdge).toBe("auto");
  });

  it("AndroidManifest.xml が WebView の online イベント検知に必要な ACCESS_NETWORK_STATE 権限を宣言していること", () => {
    const manifestPath = path.resolve(
      repoRoot,
      "android/app/src/main/AndroidManifest.xml",
    );
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = fs.readFileSync(manifestPath, "utf8");

    expect(manifest).toContain("android.permission.INTERNET");
    expect(manifest).toContain("android.permission.ACCESS_NETWORK_STATE");
  });

  it("MainActivity.java が黒ウィンドウ背景色と暗色背景向け白システムバーアイコンを設定していること", () => {
    const mainActivityPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/MainActivity.java",
    );
    expect(fs.existsSync(mainActivityPath)).toBe(true);
    const mainActivity = fs.readFileSync(mainActivityPath, "utf8");

    expect(mainActivity).toContain("Color.BLACK");
    expect(mainActivity).toContain("WindowCompat.getInsetsController");
    expect(mainActivity).toContain("WindowInsetsControllerCompat");
    expect(mainActivity).toContain("setAppearanceLightStatusBars(false)");
    expect(mainActivity).toContain("setAppearanceLightNavigationBars(false)");
  });

  it(".agents/environment.json が sudo を使わず冪等な install コマンドを定義していること", () => {
    const envJsonPath = path.resolve(repoRoot, ".agents/environment.json");
    expect(fs.existsSync(envJsonPath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(envJsonPath, "utf8")) as {
      install?: string;
    };
    expect(typeof parsed.install).toBe("string");
    expect(parsed.install).not.toMatch(/\bsudo\b/);
    expect(parsed.install).not.toMatch(/--with-deps/);
    expect(parsed.install).toContain("core.hooksPath .githooks");
    expect(parsed.install).toContain("npm ci");
    expect(parsed.install).toContain("npx playwright install chromium");
  });

  it("android/app/build.gradle が package.json バージョン連動と安全な署名フォールバックを備えていること", () => {
    const gradlePath = path.resolve(repoRoot, "android/app/build.gradle");
    expect(fs.existsSync(gradlePath)).toBe(true);
    const gradle = fs.readFileSync(gradlePath, "utf8");

    expect(gradle).toContain('applicationId "com.highsoar.exlibris"');
    expect(gradle).toContain("package.json");
    expect(gradle).toContain("ANDROID_KEYSTORE_BASE64");
    expect(gradle).toContain(
      "com.google.android.gms:play-services-auth:21.4.0",
    );
  });

  it("GitHub Actions ワークフローが run ブロック内への直接式展開を行わず node:24-bookworm パリティを維持していること", () => {
    const workflowFiles = ["ci.yml", "build-android.yml", "release.yml"];
    for (const file of workflowFiles) {
      const fullPath = path.resolve(repoRoot, ".github/workflows", file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, "utf8");

      const lines = content.split("\n");
      let inRunBlock = false;
      let runIndent = 0;

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;

        const indent = line.search(/\S/);
        if (inRunBlock && indent <= runIndent) {
          inRunBlock = false;
        }

        if (/^\s*(?:-\s*)?run:\s*\|?\s*$/.test(line)) {
          inRunBlock = true;
          runIndent = indent;
          continue;
        }

        const inlineRunMatch = line.match(/^\s*(?:-\s*)?run:\s*(.+)$/);
        if (inlineRunMatch) {
          expect(
            inlineRunMatch[1],
            `${file} has inline expression inside run: ${line}`,
          ).not.toContain("${{");
          continue;
        }

        if (inRunBlock) {
          expect(
            line,
            `${file} has direct expression interpolation inside run block: ${line}`,
          ).not.toContain("${{");
        }
      }
    }

    const ciContent = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/ci.yml"),
      "utf8",
    );
    expect(ciContent).toContain("image: node:24-bookworm");
    expect(ciContent).toContain("quality-gate:");
  });

  it("android/app/build.gradle が applicationId を固定し versionName を BUILD_NAME / -PversionName / package.json 順で解決すること (AC-APK-01, AC-APK-02)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    expect(gradle).toContain('applicationId "com.highsoar.exlibris"');
    expect(gradle).toContain('System.getenv("BUILD_NAME")');
    expect(gradle).toContain('project.findProperty("versionName")');
    expect(gradle).toContain("packageJson.version");
    expect(gradle).toContain("versionName appVersionName");
  });

  it("android/app/build.gradle が versionCode を整数パースし NumberFormatException および [1, 2100000000] 範囲外時に GradleException で停止すること (AC-APK-02)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    expect(gradle).toContain('System.getenv("BUILD_NUMBER")');
    expect(gradle).toContain('project.findProperty("versionCode")');
    expect(gradle).toContain("Integer.parseInt");
    expect(gradle).toContain("NumberFormatException");
    expect(gradle).toMatch(/appVersionCode\s*<\s*1/);
    expect(gradle).toMatch(/appVersionCode\s*>\s*2_?100_?000_?000/);
    expect(gradle).toContain("GradleException");
  });

  it("android/app/build.gradle が 4 署名環境変数の一部欠落時に暗黙フォールバックせず GradleException で停止すること (AC-APK-01)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    const requiredEnvVars = [
      "ANDROID_KEYSTORE_BASE64",
      "ANDROID_KEYSTORE_PASSWORD",
      "ANDROID_KEY_ALIAS",
      "ANDROID_KEY_PASSWORD",
    ];
    for (const envVar of requiredEnvVars) {
      expect(gradle).toContain(envVar);
    }

    expect(gradle).toContain(".trim()");
    expect(gradle).toContain("GradleException");
    expect(gradle).not.toMatch(
      /System\.getenv\("ANDROID_KEYSTORE_PASSWORD"\)[^\n]*'android'/,
    );
    expect(gradle).not.toMatch(
      /System\.getenv\("ANDROID_KEY_ALIAS"\)[^\n]*'androiddebugkey'/,
    );
    expect(gradle).not.toMatch(
      /System\.getenv\("ANDROID_KEY_PASSWORD"\)[^\n]*resolvedStorePassword/,
    );
  });

  it("android/app/build.gradle が ANDROID_KEYSTORE_BASE64 の空白・改行除去後に Base64.getDecoder().decode で厳密デコードし不正/0バイト時に GradleException で停止すること (AC-APK-01)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    expect(gradle).toContain("import java.util.Base64");
    expect(gradle).toMatch(/replaceAll\([^)]*\\s\+[^)]*\)/);
    expect(gradle).toContain("Base64.getDecoder().decode");
    expect(gradle).not.toContain(".decodeBase64()");
    expect(gradle).toContain("IllegalArgumentException");
    expect(gradle).toMatch(/\.length\s*==\s*0/);
  });

  it("android/app/build.gradle が hasEnvKeystore とローカル ../debug.keystore を厳格分離し release へのデバッグ鍵フォールバックを禁止すること (AC-APK-01)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    expect(gradle).toContain("hasEnvKeystore");
    expect(gradle).toContain("hasLocalDebugKeystore");
    expect(gradle).not.toContain("hasCustomKeystore");
    expect(gradle).toContain("file('../debug.keystore')");
    expect(gradle).toMatch(
      /signingConfig\s+hasEnvKeystore\s*\?\s*signingConfigs\.getByName\("release"\)\s*:\s*null/,
    );
    expect(gradle).not.toMatch(
      /release\s*\{[^}]*?signingConfigs\.getByName\("debug"\)/,
    );
    expect(gradle).not.toMatch(/release\s*\{[^}]*?defaultDebugKeystore/);
  });

  it("android/app/build.gradle が gradle.taskGraph.whenReady で REQUIRE_FIXED_SIGNING=true および Release 系タスク（ReleaseBundle 等含む）の無署名ビルドを GradleException で停止すること (AC-APK-01, AC-APK-03)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    expect(gradle).toContain("gradle.taskGraph.whenReady");
    expect(gradle).toContain('System.getenv("REQUIRE_FIXED_SIGNING")');
    expect(gradle).toContain(
      "^(assemble|bundle|package|sign).*Release(Bundle|Apks|UniversalApk)?$",
    );
    expect(gradle).toContain("!hasEnvKeystore");
  });

  it("android/app/build.gradle が Configuration Phase で ci-signing.keystore を書き出さず Execution Phase タスク (prepareCiSigningKeystore, mustRunAfter clean) に遅延して clean 併用ビルドを保証すること (AC-APK-01)", () => {
    const gradle = fs.readFileSync(
      path.resolve(repoRoot, "android/app/build.gradle"),
      "utf8",
    );

    const configBlock = gradle.slice(0, gradle.indexOf("android {"));
    expect(configBlock).not.toContain("ciKeystoreFile.bytes");
    expect(gradle).toContain('tasks.register("prepareCiSigningKeystore")');
    expect(gradle).toContain("mustRunAfter");
    expect(gradle).toContain("doLast");
    expect(gradle).toContain("validateSigning");
    expect(gradle).toContain("prepareSigningKeystoreTask");
  });

  it("build-android.yml が concurrency (cancel-in-progress: false) を設定し並列実行による versionCode 逆転を防ぐこと (AC-APK-02)", () => {
    const content = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/build-android.yml"),
      "utf8",
    );

    expect(content).toContain("concurrency:");
    expect(content).toContain(
      "group: ${{ github.workflow }}-${{ github.ref }}",
    );
    expect(content).toContain("cancel-in-progress: false");
  });

  it("build-android.yml と release.yml がビルド前に 4 Secrets 非空および ANDROID_KEYSTORE_BASE64 有効 Base64 を検証し不備時 exit 1 で停止すること (AC-APK-03)", () => {
    for (const file of ["build-android.yml", "release.yml"]) {
      const content = fs.readFileSync(
        path.resolve(repoRoot, ".github/workflows", file),
        "utf8",
      );

      expect(content).toContain("secrets.ANDROID_KEYSTORE_BASE64");
      expect(content).toContain("secrets.ANDROID_KEYSTORE_PASSWORD");
      expect(content).toContain("secrets.ANDROID_KEY_ALIAS");
      expect(content).toContain("secrets.ANDROID_KEY_PASSWORD");
      expect(content).toMatch(/Validate.*[Ss]igning.*[Ss]ecrets/);
      expect(content).toMatch(/process\.exit\(1\)|exit 1/);

      const validateIdx = content.search(/Validate.*[Ss]igning.*[Ss]ecrets/);
      const buildIdx = content.search(/Build (Web Assets|Android Debug APK)/);
      expect(validateIdx).toBeGreaterThan(-1);
      expect(buildIdx).toBeGreaterThan(validateIdx);
    }

    const releaseContent = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/release.yml"),
      "utf8",
    );
    expect(releaseContent).toMatch(
      /Validate.*[Ss]igning.*[Ss]ecrets[\s\S]*?if:\s*steps\.check_existing\.outputs\.exists\s*==\s*'false'/,
    );
  });

  it("build-android.yml と release.yml が github.run_number を BUILD_NUMBER に使わず共通式 Math.floor(Date.now() / 1000) - 1_700_000_000 と [1, 2_100_000_000] 検証で計算すること (AC-APK-02)", () => {
    for (const file of ["build-android.yml", "release.yml"]) {
      const content = fs.readFileSync(
        path.resolve(repoRoot, ".github/workflows", file),
        "utf8",
      );

      expect(content).not.toContain("github.run_number");
      expect(content).toContain(
        "Math.floor(Date.now() / 1000) - 1_700_000_000",
      );
      expect(content).toContain("2_100_000_000");
      expect(content).toMatch(/version_code=/);
      expect(content).toMatch(
        /BUILD_NUMBER:\s*\$\{\{\s*steps\.[a-zA-Z0-9_-]+\.outputs\.version_code\s*\}\}/,
      );
    }
  });

  it('build-android.yml と release.yml が Gradle 実行ステップへ REQUIRE_FIXED_SIGNING: "true" を注入すること (AC-APK-03)', () => {
    const buildAndroid = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/build-android.yml"),
      "utf8",
    );
    const matchesInBuild =
      buildAndroid.match(/REQUIRE_FIXED_SIGNING:\s*"true"/g) ?? [];
    expect(matchesInBuild.length).toBeGreaterThanOrEqual(2);

    const release = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/release.yml"),
      "utf8",
    );
    expect(release).toMatch(/REQUIRE_FIXED_SIGNING:\s*"true"/);
  });

  it("build-android.yml と release.yml がビルド後に apksigner 優先・失敗非フォールバック・keytool 不在時フォールバック・大文字コロン区切り SHA-1/SHA-256 正規化・空抽出停止・GITHUB_STEP_SUMMARY 出力を行うこと (AC-APK-04)", () => {
    for (const file of ["build-android.yml", "release.yml"]) {
      const content = fs.readFileSync(
        path.resolve(repoRoot, ".github/workflows", file),
        "utf8",
      );

      expect(content).toContain("build-tools");
      expect(content).toContain("apksigner");
      expect(content).toContain("verify --print-certs");
      expect(content).toContain("keytool -printcert -jarfile");
      expect(content).toContain("GITHUB_STEP_SUMMARY");
      expect(content).toContain("com.highsoar.exlibris");
      expect(content).toContain("Fixed Keystore (GitHub Secrets)");
      expect(content).toContain("SHA-1");
      expect(content).toContain("SHA-256");
      expect(content).toMatch(/toUpperCase\(\)|tr 'a-f' 'A-F'/);

      // Step Summary ステップの env に secrets.* を渡さないこと
      const summaryIdx = content.search(
        /Verify APK Signature.*Step Summary|GITHUB_STEP_SUMMARY/,
      );
      expect(summaryIdx).toBeGreaterThan(-1);
      const afterSummary = content.slice(summaryIdx);
      expect(afterSummary).not.toContain("secrets.ANDROID_KEYSTORE");
    }
  });

  it("release.yml が main ブランチ保護・package.json トリガー・v0.0.0 スキップ・署名済み APK リリース作成契約を維持すること (AC-APK-05)", () => {
    const release = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/release.yml"),
      "utf8",
    );

    expect(release).toContain("branches: [main]");
    expect(release).toContain('"package.json"');
    expect(release).toContain("workflow_dispatch:");
    expect(release).toContain("refs/heads/main");
    expect(release).toContain("v0.0.0");
    expect(release).toContain("gh release create");
  });

  it("release.yml が vX.Y.md と vX.Y-*.md 双方の品質分析レポートを検出し v0.1.md 形式で Release ノートにリンクすること (AC-APK-05, R1-20)", () => {
    const release = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/release.yml"),
      "utf8",
    );

    const patternMatch = release.match(
      /const\s+reportPattern\s*=\s*new RegExp\((`[^`]+`)\)/,
    );
    expect(patternMatch).not.toBeNull();

    // Evaluate the exact template expression for major=0, minor=1
    const major = "0";
    const minor = "1";
    const reportPattern = new RegExp(`^v${major}\\.${minor}(?:-.*)?\\.md$`);
    expect(release).toContain(
      "new RegExp(`^v${major}\\\\.${minor}(?:-.*)?\\\\.md$`)",
    );
    expect(release).toContain("docs/quality/reports/");
    expect(reportPattern.test("v0.1.md")).toBe(true);
    expect(reportPattern.test("v0.1-appendix.md")).toBe(true);
    expect(reportPattern.test("v0.10.md")).toBe(false);
    expect(reportPattern.test("v1.1.md")).toBe(false);
    expect(reportPattern.test("phase3-poc.md")).toBe(false);
  });

  it("release.yml が必要な権限を持ち APK ビルド前に SemVer 後退防止と対象 SHA の CI quality-gate 成功を検証すること (AC-APK-05, R1-16)", () => {
    const release = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/release.yml"),
      "utf8",
    );

    expect(release).toMatch(
      /permissions:\s*\n\s+actions:\s*read\s*\n\s+checks:\s*read\s*\n\s+contents:\s*write/,
    );
    expect(release).toContain("refs/tags/v");
    expect(release).toContain("Verify SemVer progression");
    expect(release).toContain("Verify CI quality-gate passed");
    expect(release).toContain("actions/workflows/ci.yml/runs");
    expect(release).toContain("Lint, Test & Quality Gates");

    const checkExistingIdx = release.indexOf("Check existing tag and release");
    const semverIdx = release.indexOf("Verify SemVer progression");
    const ciVerifyIdx = release.indexOf("Verify CI quality-gate passed");
    const buildApkIdx = release.indexOf("Build Signed Release APK");
    expect(checkExistingIdx).toBeGreaterThan(-1);
    expect(semverIdx).toBeGreaterThan(checkExistingIdx);
    expect(ciVerifyIdx).toBeGreaterThan(semverIdx);
    expect(buildApkIdx).toBeGreaterThan(ciVerifyIdx);

    const semverSection = release.slice(semverIdx, ciVerifyIdx);
    expect(semverSection).toContain("set -euo pipefail");
    expect(semverSection).not.toMatch(/git ls-remote[^\n]*\|/);
  });

  it("ci.yml の android-compile ジョブが Secret 非依存で ./gradlew assembleDebug を維持しつつゼロコンフィグ異常系 Gradle ガード検証ステップを含むこと (AC-APK-03)", () => {
    const ci = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/ci.yml"),
      "utf8",
    );

    expect(ci).not.toContain("secrets.");
    const androidCompileSection = ci.slice(ci.indexOf("android-compile:"));
    expect(androidCompileSection).toContain("./gradlew assembleDebug");
    expect(androidCompileSection).toContain("./gradlew help");
    expect(androidCompileSection).toContain("./gradlew assembleRelease");
    expect(androidCompileSection).toContain("./gradlew signReleaseBundle");
    expect(androidCompileSection).toContain("ci-signing.keystore");
    expect(androidCompileSection).toContain("ANDROID_KEYSTORE_BASE64");
    expect(androidCompileSection).toContain("BUILD_NUMBER=0");
    expect(androidCompileSection).toContain("BUILD_NUMBER=2100000001");
    expect(androidCompileSection).toContain("BUILD_NUMBER=abc");
    expect(androidCompileSection).toContain("REQUIRE_FIXED_SIGNING=true");
  });

  it("MainActivity.javaがonCreateのsuper.onCreateより前にregisterPlugin(GoogleAuthPlugin.class)を呼び出すこと (AC-GD-01)", () => {
    const mainActivityPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/MainActivity.java",
    );
    const mainActivity = fs.readFileSync(mainActivityPath, "utf8");

    const registerIdx = mainActivity.indexOf(
      "registerPlugin(GoogleAuthPlugin.class);",
    );
    const superOnCreateIdx = mainActivity.indexOf(
      "super.onCreate(savedInstanceState);",
    );
    expect(registerIdx).toBeGreaterThan(-1);
    expect(superOnCreateIdx).toBeGreaterThan(registerIdx);
  });

  it("GoogleAuthPlugin.javaがCapacitor 7コール管理・2スコープ/drive.readonlyフォールバック・authorizeAppDataScope・hasReadonlyScope必須検証・既存メール保護・clearToken先行・@Nullableメール参照・障害時SharedPreferences保護・revoke POST・destroy解放を満たすこと (AC-GD-01, AC-GD-15, AC-GD-16)", () => {
    const pluginPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/GoogleAuthPlugin.java",
    );
    expect(fs.existsSync(pluginPath)).toBe(true);
    const pluginSource = fs.readFileSync(pluginPath, "utf8");

    // クラス宣言・CapacitorPlugin登録
    expect(pluginSource).toContain("package com.highsoar.exlibris;");
    expect(pluginSource).toContain(
      '@CapacitorPlugin(name = "GoogleAuthPlugin")',
    );

    // スコープ: drive.readonly + drive.appdata 定数および切替ヘルパー
    expect(pluginSource).toContain(
      'DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"',
    );
    expect(pluginSource).toContain(
      'DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"',
    );
    expect(pluginSource).toContain(
      "buildAuthorizationRequest(boolean includeAppDataScope)",
    );
    expect(pluginSource).toContain(
      "Arrays.asList(new Scope(DRIVE_READONLY_SCOPE), new Scope(DRIVE_APPDATA_SCOPE))",
    );
    expect(pluginSource).toContain(
      "Collections.singletonList(new Scope(DRIVE_READONLY_SCOPE))",
    );

    // 個別スコープ検証（getGrantedScopes による hasReadonlyScope / hasAppDataScope 厳密判定）
    expect(pluginSource).toContain("getGrantedScopes()");
    expect(pluginSource).toContain("grantedScopes.contains(");
    expect(pluginSource).toContain("DRIVE_READONLY_SCOPE");
    expect(pluginSource).toContain("DRIVE_APPDATA_SCOPE");
    expect(pluginSource).toContain('"hasAppDataScope"');

    // Capacitor 7 ActivityResult と非非推奨 saveCall/getSavedCall/releaseCall + 二重起動ガード
    expect(pluginSource).toContain(
      "ActivityResultContracts.StartIntentSenderForResult",
    );
    expect(pluginSource).toContain("getBridge().registerForActivityResult");
    expect(pluginSource).toContain("getBridge().saveCall(");
    expect(pluginSource).toContain("getBridge().getSavedCall(");
    expect(pluginSource).toContain("getBridge().releaseCall(");
    expect(pluginSource).not.toContain("freeSavedCall");
    expect(pluginSource).toContain("pendingAuthCallId");
    expect(pluginSource).toContain("pendingAuthKind");
    expect(pluginSource).toContain("pendingAuthEpoch");
    expect(pluginSource).toContain('"signIn"');
    expect(pluginSource).toContain('"appDataScope"');
    expect(pluginSource).not.toContain("pendingSignInCallId");
    expect(pluginSource).not.toContain("pendingSignInEpoch");

    // hasResolution() 分岐と getAuthorizationResultFromIntent
    expect(pluginSource).toContain("hasResolution()");
    expect(pluginSource).toContain("getAuthorizationResultFromIntent");
    expect(pluginSource).toContain("Activity.RESULT_CANCELED");
    expect(pluginSource).toContain("Activity.RESULT_OK");

    // clearToken 先行実行（ClearTokenRequest）
    expect(pluginSource).toContain("ClearTokenRequest.builder()");
    expect(pluginSource).toContain(".clearToken(");

    // @Nullable 安全な toGoogleSignInAccount() 参照 + drive/v3/about 補完 + フォールバック + 既存メール保護
    expect(pluginSource).toContain("toGoogleSignInAccount()");
    expect(pluginSource).not.toMatch(/toGoogleSignInAccount\(\)\s*\./);
    expect(pluginSource).toContain(
      "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
    );
    expect(pluginSource).toContain("Google Drive 連携済み");
    expect(pluginSource).toContain("boolean preserveExistingEmail");
    expect(pluginSource).toMatch(
      /if\s*\(\s*!FALLBACK_EMAIL_LABEL\.equals\(email\)\s*\)\s*\{[\s\S]*?editor\.putString\(PREF_KEY_EMAIL,\s*email\);[\s\S]*?\}\s*else\s+if\s*\(\s*!preserveExistingEmail\s*\)\s*\{[\s\S]*?editor\.remove\(PREF_KEY_EMAIL\);/,
    );

    // SharedPreferences 保護 & 一時的障害 AUTH_NETWORK_ERROR
    expect(pluginSource).toContain('"exlibris_google_auth"');
    expect(pluginSource).toContain("Context.MODE_PRIVATE");
    expect(pluginSource).toContain("CommonStatusCodes.NETWORK_ERROR");
    expect(pluginSource).toContain("CommonStatusCodes.TIMEOUT");
    expect(pluginSource).toContain("CommonStatusCodes.INTERRUPTED");
    expect(pluginSource).toContain('"AUTH_NETWORK_ERROR"');
    expect(pluginSource).toContain('"AUTH_REQUIRED"');

    // authorizeAppDataScope 増分認可メソッド契約（allowCachedPrefEmail = true・既存メール保持・エラー時 prefs 非消去）
    expect(pluginSource).toMatch(
      /@PluginMethod\s+public\s+void\s+authorizeAppDataScope\s*\(\s*PluginCall\s+call\s*\)/,
    );
    const authorizeAppDataMatch = pluginSource.match(
      /public void authorizeAppDataScope\(PluginCall call\)\s*\{([\s\S]*?)\n\s{4}\}/,
    );
    expect(authorizeAppDataMatch).not.toBeNull();
    expect(authorizeAppDataMatch![1]).toContain(
      "startInteractiveAuthorization(call, AUTH_KIND_APPDATA_SCOPE);",
    );
    expect(authorizeAppDataMatch![1]).not.toContain("clearAuthPreferences");

    const interactiveMethodMatch = pluginSource.match(
      /private void startInteractiveAuthorization\([\s\S]*?\n\s{4}\}/,
    );
    expect(interactiveMethodMatch).not.toBeNull();
    expect(interactiveMethodMatch![0]).not.toContain("clearAuthPreferences");
    expect(interactiveMethodMatch![0]).toMatch(
      /resolveEmailAndReply\([\s\S]*?isAppDataScope,/,
    );
    expect(interactiveMethodMatch![0]).toMatch(
      /saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*isAppDataScope,\s*epochAtStart,\s*prefsEpochAtStart,\s*isAppDataScope\s*\)/,
    );

    const activityResultMatch = pluginSource.match(
      /private void handleAuthorizationActivityResult\([\s\S]*?\n\s{4}\}/,
    );
    expect(activityResultMatch).not.toBeNull();
    expect(activityResultMatch![0]).not.toContain("clearAuthPreferences");
    expect(activityResultMatch![0]).toMatch(
      /resolveEmailAndReply\([\s\S]*?isAppDataScope,/,
    );
    expect(activityResultMatch![0]).toMatch(
      /saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*isAppDataScope,\s*epochAtStart,\s*prefsEpochAtStart,\s*isAppDataScope\s*\)/,
    );

    // restoreSession の 2スコープ -> drive.readonly 透過フォールバック & 世代不一致時 unlinked 解決
    const restoreMethodMatch = pluginSource.match(
      /public void restoreSession\(PluginCall call\)\s*\{([\s\S]*?)\n\s{4}\}/,
    );
    expect(restoreMethodMatch).not.toBeNull();
    const restoreBody = restoreMethodMatch![1]!;
    expect(restoreBody).toContain("buildAuthorizationRequest(true)");
    expect(restoreBody).toContain("executeRestoreReadonlyFallback(");
    expect(restoreBody).not.toContain("clearAuthPreferences");
    expect(pluginSource).toMatch(
      /private\s+void\s+executeRestoreReadonlyFallback[\s\S]*?buildAuthorizationRequest\(false\)[\s\S]*?clearAuthPreferencesIfEpochMatches\(epochAtStart,\s*prefsEpochAtStart\);/,
    );
    expect(
      restoreBody.match(
        /authEpoch\.get\(\)\s*!=\s*epochAtStart[\s\S]*?call\.resolve\(buildStatusResult\("unlinked"\)\)/g,
      )?.length ?? 0,
    ).toBeGreaterThanOrEqual(3);

    // refreshAccessToken の 2スコープ -> drive.readonly 透過フォールバック
    expect(pluginSource).toMatch(
      /executeAuthorizeForRefresh[\s\S]*?buildAuthorizationRequest\(true\)[\s\S]*?executeRefreshReadonlyFallback\(/,
    );
    expect(pluginSource).toMatch(
      /private\s+void\s+executeRefreshReadonlyFallback[\s\S]*?buildAuthorizationRequest\(false\)[\s\S]*?clearAuthPreferencesIfEpochMatches\(epochAtStart,\s*prefsEpochAtStart\);/,
    );

    // revoke POST フォームボディ送信（クエリ文字列露出禁止）
    expect(pluginSource).toContain("https://oauth2.googleapis.com/revoke");
    expect(pluginSource).toContain('"POST"');
    expect(pluginSource).toContain("application/x-www-form-urlencoded");
    expect(pluginSource).toContain("URLEncoder.encode");
    expect(pluginSource).toContain("StandardCharsets.UTF_8");
    expect(pluginSource).not.toMatch(/oauth2\.googleapis\.com\/revoke\?token=/);

    // handleOnDestroy での ExecutorService shutdownNow() と揮発状態リセット
    expect(pluginSource).toContain("handleOnDestroy()");
    expect(pluginSource).toContain("shutdownNow()");

    // authEpoch 世代競合時の PluginCall 確定解放・pendingAuthEpoch 契約
    expect(pluginSource).toMatch(
      /authorize\(buildAuthorizationRequest\(true\)\)\s*\.addOnSuccessListener\(authResult\s*->\s*\{[\s\S]*?authEpoch\.get\(\)\s*!=\s*epochAtStart[\s\S]*?authorizationLauncher\.launch/,
    );
    expect(pluginSource).toMatch(
      /handleAuthorizationActivityResult[\s\S]*?epochAtStart\s*=\s*pendingAuthEpoch[\s\S]*?authEpoch\.get\(\)\s*!=\s*epochAtStart/,
    );
    expect(pluginSource).not.toContain("epochAtResult");

    // authorizeAppDataScope の hasReadonlyScope 未付与時は ERROR_AUTH_FAILED、signIn は ERROR_AUTH_REQUIRED
    expect(pluginSource).toMatch(
      /isAppDataScope\s*\?\s*ERROR_AUTH_FAILED\s*:\s*ERROR_AUTH_REQUIRED/,
    );

    // refreshAccessToken / executeAuthorizeForRefresh / fallback の失敗リスナーでも世代不一致時は ERROR_AUTH_REQUIRED で reject すること
    const refreshFailureMatches =
      pluginSource.match(
        /\.addOnFailureListener\(ex\s*->\s*\{[\s\S]*?authEpoch\.get\(\)\s*!=\s*epochAtStart[\s\S]*?ERROR_AUTH_REQUIRED[\s\S]*?\}\)/g,
      ) ?? [];
    expect(refreshFailureMatches.length).toBeGreaterThanOrEqual(4);

    // Activity 破棄競合時の RejectedExecutionException 保護と getContext() null ガード (R1-17)
    expect(pluginSource).toContain(
      "import java.util.concurrent.RejectedExecutionException;",
    );
    const rejectedCatchMatches =
      pluginSource.match(/catch\s*\(\s*RejectedExecutionException\b/g) ?? [];
    expect(rejectedCatchMatches.length).toBeGreaterThanOrEqual(2);
    expect(pluginSource).toMatch(
      /@Nullable\s+private\s+SharedPreferences\s+getAuthPreferences\(\)\s*\{\s*Context\s+context\s*=\s*getContext\(\);\s*if\s*\(\s*context\s*==\s*null\s*\)\s*\{\s*return\s+null;\s*\}/,
    );

    // authLock・2世代排他（R1-07, R1-16）: フィールド・原子ヘルパー・全経路伝播・ロック外 resolve/reject
    expect(pluginSource).toContain("private int prefsWriteEpoch = 0;");
    expect(pluginSource).toContain(
      "private volatile int pendingAuthPrefsEpoch = 0;",
    );
    expect(pluginSource).not.toMatch(/\bsaveAuthPreferences\s*\(/);
    expect(pluginSource).not.toMatch(/\bclearAuthPreferences\s*\(/);
    expect(pluginSource).not.toContain("editor.commit()");
    expect(pluginSource).toContain("editor.apply()");

    const extractMethod = (signatureRegex: RegExp): string => {
      const match = pluginSource.match(signatureRegex);
      expect(match).not.toBeNull();
      return match![0];
    };

    const saveHelper = extractMethod(
      /private boolean saveAuthPreferencesIfEpochMatches\([\s\S]*?\n\s{4}\}/,
    );
    expect(saveHelper).toContain("synchronized (authLock)");
    expect(saveHelper).toMatch(
      /isDestroyed\s*\|\|\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\|\|\s*prefsWriteEpoch\s*!=\s*prefsEpochAtStart/,
    );
    expect(saveHelper).toMatch(
      /if\s*\(\s*advancePrefsWriteEpoch\s*\)\s*\{\s*prefsWriteEpoch\s*\+=\s*1;\s*\}/,
    );
    expect(saveHelper).toContain(
      "saveAuthPreferencesLocked(email, preserveExistingEmail);",
    );

    const clearHelper = extractMethod(
      /private boolean clearAuthPreferencesIfEpochMatches\([\s\S]*?\n\s{4}\}/,
    );
    expect(clearHelper).toContain("synchronized (authLock)");
    expect(clearHelper).toMatch(
      /isDestroyed\s*\|\|\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\|\|\s*prefsWriteEpoch\s*!=\s*prefsEpochAtStart/,
    );
    expect(clearHelper).toContain("clearAuthPreferencesLocked();");

    // 6 コールバック・2 フォールバッククリアでの原子ヘルパー利用と旧直接呼出の封じ込め
    expect(
      pluginSource.match(/\bsaveAuthPreferencesIfEpochMatches\s*\(/g)?.length ??
        0,
    ).toBe(7); // 定義 1 + 呼出 6
    expect(
      pluginSource.match(/\bclearAuthPreferencesIfEpochMatches\s*\(/g)
        ?.length ?? 0,
    ).toBe(3); // 定義 1 + 呼出 2
    expect(
      pluginSource.match(/\bsaveAuthPreferencesLocked\s*\(/g)?.length ?? 0,
    ).toBe(2); // 定義 1 + saveAuthPreferencesIfEpochMatches 内 1
    expect(
      pluginSource.match(/\bclearAuthPreferencesLocked\s*\(/g)?.length ?? 0,
    ).toBe(3); // 定義 1 + signOut 内 1 + clearAuthPreferencesIfEpochMatches 内 1

    // handleOnDestroy・signOut の authLock 内原子実行
    const destroyMethod = extractMethod(
      /protected void handleOnDestroy\(\)\s*\{[\s\S]*?\n\s{4}\}/,
    );
    expect(destroyMethod).toMatch(
      /synchronized\s*\(\s*authLock\s*\)\s*\{[\s\S]*?isDestroyed\s*=\s*true;[\s\S]*?authEpoch\.incrementAndGet\(\);[\s\S]*?prefsWriteEpoch\s*\+=\s*1;[\s\S]*?pendingAuthPrefsEpoch\s*=\s*0;[\s\S]*?authInProgress\s*=\s*false;[\s\S]*?\}/,
    );

    const signOutMethod = extractMethod(
      /public void signOut\(PluginCall call\)\s*\{[\s\S]*?\n\s{4}\}/,
    );
    expect(signOutMethod).toMatch(
      /synchronized\s*\(\s*authLock\s*\)\s*\{[\s\S]*?authEpoch\.incrementAndGet\(\);[\s\S]*?prefsWriteEpoch\s*\+=\s*1;[\s\S]*?clearAuthPreferencesLocked\(\);[\s\S]*?\}/,
    );

    // restoreSession: authLock 内で epochAtStart / prefsEpochAtStart / isLinked を捕捉し両世代を伝播
    expect(restoreBody).toMatch(
      /synchronized\s*\(\s*authLock\s*\)\s*\{[\s\S]*?epochAtStart\s*=\s*authEpoch\.get\(\);[\s\S]*?prefsEpochAtStart\s*=\s*prefsWriteEpoch;[\s\S]*?isLinked\s*=/,
    );
    expect(restoreBody).toContain(
      "executeRestoreReadonlyFallback(call, authClient, epochAtStart, prefsEpochAtStart);",
    );
    expect(restoreBody).toMatch(
      /!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*true,\s*epochAtStart,\s*prefsEpochAtStart,\s*false\s*\)[\s\S]*?if\s*\(\s*!isDestroyed\s*\)[\s\S]*?call\.resolve\(buildStatusResult\("unlinked"\)\)/,
    );

    const restoreFallbackMethod = extractMethod(
      /private void executeRestoreReadonlyFallback\([\s\S]*?\n\s{4}\}/,
    );
    expect(restoreFallbackMethod).toContain("int prefsEpochAtStart");
    expect(restoreFallbackMethod).toMatch(
      /clearAuthPreferencesIfEpochMatches\(epochAtStart,\s*prefsEpochAtStart\);[\s\S]*?if\s*\(\s*!isDestroyed\s*\)[\s\S]*?call\.resolve\(buildStatusResult\("unlinked"\)\)/,
    );
    expect(restoreFallbackMethod).toMatch(
      /!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*true,\s*epochAtStart,\s*prefsEpochAtStart,\s*false\s*\)[\s\S]*?if\s*\(\s*!isDestroyed\s*\)[\s\S]*?call\.resolve\(buildStatusResult\("unlinked"\)\)/,
    );

    // refreshAccessToken -> executeAuthorizeForRefresh -> executeRefreshReadonlyFallback 伝播と抑止
    const refreshMethod = extractMethod(
      /public void refreshAccessToken\(PluginCall call\)\s*\{[\s\S]*?\n\s{4}\}/,
    );
    expect(refreshMethod).toMatch(
      /synchronized\s*\(\s*authLock\s*\)\s*\{[\s\S]*?epochAtStart\s*=\s*authEpoch\.get\(\);[\s\S]*?prefsEpochAtStart\s*=\s*prefsWriteEpoch;[\s\S]*?\}/,
    );
    expect(refreshMethod).toContain(
      "executeAuthorizeForRefresh(call, authClient, epochAtStart, prefsEpochAtStart);",
    );

    const refreshAuthorizeMethod = extractMethod(
      /private void executeAuthorizeForRefresh\([\s\S]*?\n\s{4}\}/,
    );
    expect(refreshAuthorizeMethod).toContain("int prefsEpochAtStart");
    expect(refreshAuthorizeMethod).toContain(
      "executeRefreshReadonlyFallback(call, authClient, epochAtStart, prefsEpochAtStart);",
    );
    expect(refreshAuthorizeMethod).toMatch(
      /!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*true,\s*epochAtStart,\s*prefsEpochAtStart,\s*false\s*\)[\s\S]*?if\s*\(\s*!isDestroyed\s*\)[\s\S]*?ERROR_AUTH_REQUIRED/,
    );

    const refreshFallbackMethod = extractMethod(
      /private void executeRefreshReadonlyFallback\([\s\S]*?\n\s{4}\}/,
    );
    expect(refreshFallbackMethod).toContain("int prefsEpochAtStart");
    expect(refreshFallbackMethod).toMatch(
      /clearAuthPreferencesIfEpochMatches\(epochAtStart,\s*prefsEpochAtStart\)/,
    );
    expect(refreshFallbackMethod).toMatch(
      /!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*true,\s*epochAtStart,\s*prefsEpochAtStart,\s*false\s*\)[\s\S]*?if\s*\(\s*!isDestroyed\s*\)[\s\S]*?ERROR_AUTH_REQUIRED/,
    );

    // startInteractiveAuthorization: signIn 開始時のみ 2 世代加算・authorizeAppDataScope 成功時のみ prefsWriteEpoch 加算・clearAuthInProgress は saveAuthPreferencesIfEpochMatches 完了後の finally で解放
    expect(interactiveMethodMatch![0]).toMatch(
      /if\s*\(\s*!isAppDataScope\s*\)\s*\{\s*authEpoch\.incrementAndGet\(\);\s*prefsWriteEpoch\s*\+=\s*1;\s*\}/,
    );
    expect(interactiveMethodMatch![0]).toContain(
      "pendingAuthPrefsEpoch = prefsEpochAtStart;",
    );
    expect(interactiveMethodMatch![0]).toMatch(
      /resolveEmailAndReply\([\s\S]*?try\s*\{[\s\S]*?if\s*\(\s*isDestroyed\s*\)\s*\{\s*return;\s*\}[\s\S]*?if\s*\(\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\)\s*\{\s*superseded\s*=\s*true;\s*return;\s*\}[\s\S]*?!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*isAppDataScope,\s*epochAtStart,\s*prefsEpochAtStart,\s*isAppDataScope\s*\)[\s\S]*?\}\s*finally\s*\{\s*clearAuthInProgress\(\);\s*\}[\s\S]*?if\s*\(\s*superseded\s*\)\s*\{\s*if\s*\(\s*!isDestroyed\s*\)\s*\{\s*call\.reject\([\s\S]*?ERROR_AUTH_REQUIRED/,
    );
    const interactiveCallback = interactiveMethodMatch![0].match(
      /resolvedEmail\s*->\s*\{[\s\S]*?call\.resolve\(buildConnectedResult\(/,
    );
    expect(interactiveCallback).not.toBeNull();
    expect(
      interactiveCallback![0].indexOf("clearAuthInProgress()"),
    ).toBeGreaterThan(
      interactiveCallback![0].indexOf("saveAuthPreferencesIfEpochMatches("),
    );

    // handleAuthorizationActivityResult: pendingAuthPrefsEpoch 捕捉・リセットと clearAuthInProgress の finally 解放・競合時 savedCall.reject
    expect(activityResultMatch![0]).toContain(
      "prefsEpochAtStart = pendingAuthPrefsEpoch;",
    );
    expect(activityResultMatch![0]).toMatch(
      /resolveEmailAndReply\([\s\S]*?try\s*\{[\s\S]*?if\s*\(\s*isDestroyed\s*\)\s*\{\s*return;\s*\}[\s\S]*?if\s*\(\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\)\s*\{\s*superseded\s*=\s*true;\s*return;\s*\}[\s\S]*?!\s*saveAuthPreferencesIfEpochMatches\(\s*resolvedEmail,\s*isAppDataScope,\s*epochAtStart,\s*prefsEpochAtStart,\s*isAppDataScope\s*\)[\s\S]*?\}\s*finally\s*\{\s*clearAuthInProgress\(\);\s*\}[\s\S]*?if\s*\(\s*superseded\s*\)\s*\{\s*if\s*\(\s*!isDestroyed\s*\)\s*\{\s*savedCall\.reject\([\s\S]*?ERROR_AUTH_REQUIRED/,
    );
    const activityCallback = activityResultMatch![0].match(
      /resolvedEmail\s*->\s*\{[\s\S]*?savedCall\.resolve\(buildConnectedResult\(/,
    );
    expect(activityCallback).not.toBeNull();
    expect(
      activityCallback![0].indexOf("clearAuthInProgress()"),
    ).toBeGreaterThan(
      activityCallback![0].indexOf("saveAuthPreferencesIfEpochMatches("),
    );

    // restoreSession / executeRestoreReadonlyFallback の ioExecutor コールバック先行 authEpoch 分岐にも !isDestroyed ガードを設けること
    expect(restoreBody).toMatch(
      /resolveEmailAndReply\([\s\S]*?if\s*\(\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\)\s*\{\s*if\s*\(\s*!isDestroyed\s*\)\s*\{\s*call\.resolve\(buildStatusResult\("unlinked"\)\);\s*\}\s*return;\s*\}/,
    );
    expect(restoreFallbackMethod).toMatch(
      /resolveEmailAndReply\([\s\S]*?if\s*\(\s*authEpoch\.get\(\)\s*!=\s*epochAtStart\s*\)\s*\{\s*if\s*\(\s*!isDestroyed\s*\)\s*\{\s*call\.resolve\(buildStatusResult\("unlinked"\)\);\s*\}\s*return;\s*\}/,
    );
    expect(
      pluginSource.match(/pendingAuthPrefsEpoch\s*=\s*0;/g)?.length ?? 0,
    ).toBeGreaterThanOrEqual(5);

    const clearAuthInProgressMethod = extractMethod(
      /private void clearAuthInProgress\(\)\s*\{[\s\S]*?\n\s{4}\}/,
    );
    expect(clearAuthInProgressMethod).toContain("pendingAuthPrefsEpoch = 0;");

    // デッドロック防止: synchronized (authLock) ブロック内で call.resolve / call.reject / savedCall.resolve / savedCall.reject / rejectWithAuthError を呼ばないこと
    const syncLockRegex = /synchronized\s*\(\s*authLock\s*\)\s*\{/g;
    let syncMatch: RegExpExecArray | null;
    let syncBlockCount = 0;
    while ((syncMatch = syncLockRegex.exec(pluginSource)) !== null) {
      syncBlockCount += 1;
      let depth = 1;
      let cursor = syncMatch.index + syncMatch[0].length;
      while (cursor < pluginSource.length && depth > 0) {
        const ch = pluginSource[cursor];
        if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
        cursor += 1;
      }
      const blockBody = pluginSource.slice(
        syncMatch.index + syncMatch[0].length,
        cursor - 1,
      );
      expect(blockBody).not.toMatch(
        /\b(?:(?:call|savedCall)\.(?:resolve|reject)|rejectWithAuthError)\s*\(/,
      );
    }
    expect(syncBlockCount).toBeGreaterThanOrEqual(10);

    // AndroidManifest は INTERNET および online 復帰検知用の ACCESS_NETWORK_STATE の 2 権限のみを維持
    const manifest = fs.readFileSync(
      path.resolve(repoRoot, "android/app/src/main/AndroidManifest.xml"),
      "utf8",
    );
    expect(manifest).toContain("android.permission.INTERNET");
    expect(manifest).toContain("android.permission.ACCESS_NETWORK_STATE");
    expect(manifest.match(/<uses-permission\b/g)?.length ?? 0).toBe(2);
  });

  it("VolumeKeyPlugin.javaが@CapacitorPlugin(VolumeKeyPlugin)・volatile状態管理・ライフサイクルリセット・volumeKeyPressed通知を満たすこと (AC-RD-31)", () => {
    const pluginPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/VolumeKeyPlugin.java",
    );
    expect(fs.existsSync(pluginPath)).toBe(true);
    const pluginSource = fs.readFileSync(pluginPath, "utf8");

    expect(pluginSource).toContain("package com.highsoar.exlibris;");
    expect(pluginSource).toContain(
      '@CapacitorPlugin(name = "VolumeKeyPlugin")',
    );
    expect(pluginSource).toContain(
      "private static volatile boolean captureEnabled = false;",
    );
    expect(pluginSource).toContain(
      "private static volatile VolumeKeyPlugin instance;",
    );
    expect(pluginSource).toContain("public void load()");
    expect(pluginSource).toContain("protected void handleOnDestroy()");
    expect(pluginSource).toContain("@PluginMethod");
    expect(pluginSource).toContain(
      "public void setCaptureEnabled(PluginCall call)",
    );
    expect(pluginSource).toContain("public static boolean isCaptureEnabled()");
    expect(pluginSource).toContain(
      "public static void emitVolumeKey(String direction)",
    );
    expect(pluginSource).toContain('"volumeKeyPressed"');
    expect(pluginSource).toContain('"direction"');
    expect(pluginSource).toContain("notifyListeners(");
  });

  it("VolumeKeyPlugin.javaがWebView再読み込み時・リスナー不在時に音量キー捕捉を自動解除しスレッドセーフ保護を行うこと (AC-RD-31, R1-03)", () => {
    const pluginPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/VolumeKeyPlugin.java",
    );
    const pluginSource = fs.readFileSync(pluginPath, "utf8");

    expect(pluginSource).toContain("import android.webkit.WebView;");
    expect(pluginSource).toContain("import com.getcapacitor.Bridge;");
    expect(pluginSource).toContain("import com.getcapacitor.WebViewListener;");
    expect(pluginSource).toContain("WebViewListener");
    expect(pluginSource).toMatch(
      /public\s+void\s+onPageStarted\s*\(\s*WebView\s+webView\s*\)[\s\S]*?captureEnabled\s*=\s*false\s*;/,
    );
    expect(pluginSource).toMatch(
      /public\s+void\s+load\s*\(\s*\)[\s\S]*?getBridge\(\)[\s\S]*?if\s*\([^)]*bridge\s*!=\s*null[^)]*\)[\s\S]*?bridge\.addWebViewListener\(/,
    );
    expect(pluginSource).toMatch(
      /protected\s+void\s+handleOnDestroy\s*\(\s*\)[\s\S]*?getBridge\(\)[\s\S]*?if\s*\([^)]*bridge\s*!=\s*null[^)]*webViewListener\s*!=\s*null[^)]*\)[\s\S]*?bridge\.removeWebViewListener\(/,
    );

    expect(pluginSource).toContain("synchronized (");
    expect(pluginSource).toMatch(
      /@Override[\s\S]*?@PluginMethod\s*\(\s*returnType\s*=\s*PluginMethod\.RETURN_NONE\s*\)[\s\S]*?public\s+void\s+addListener\s*\(\s*PluginCall\s+call\s*\)/,
    );
    expect(pluginSource).toMatch(
      /@Override[\s\S]*?@PluginMethod\s*\(\s*returnType\s*=\s*PluginMethod\.RETURN_NONE\s*\)[\s\S]*?public\s+void\s+removeListener\s*\(\s*PluginCall\s+call\s*\)[\s\S]*?hasListeners\([\s\S]*?captureEnabled\s*=\s*false\s*;/,
    );
    expect(pluginSource).toMatch(
      /@Override[\s\S]*?@PluginMethod\s*\(\s*returnType\s*=\s*PluginMethod\.RETURN_PROMISE\s*\)[\s\S]*?public\s+void\s+removeAllListeners\s*\(\s*PluginCall\s+call\s*\)[\s\S]*?captureEnabled\s*=\s*false\s*;[\s\S]*?super\.removeAllListeners\s*\(\s*call\s*\)\s*;/,
    );
    expect(pluginSource).toMatch(
      /@Override[\s\S]*?public\s+void\s+removeAllListeners\s*\(\s*\)[\s\S]*?captureEnabled\s*=\s*false\s*;[\s\S]*?super\.removeAllListeners\s*\(\s*\)\s*;/,
    );

    expect(pluginSource).toContain("hasListeners(");
    expect(pluginSource).toMatch(
      /public\s+static\s+boolean\s+isCaptureEnabled\s*\(\s*\)[\s\S]*?(?:hasListeners\(|isCaptureActiveLocked\()/,
    );
    expect(pluginSource).toMatch(
      /public\s+static\s+void\s+emitVolumeKey\s*\(\s*String\s+direction\s*\)[\s\S]*?(?:hasListeners\(|isCaptureActiveLocked\()/,
    );
  });

  it("MainActivity.javaがVolumeKeyPluginを登録しdispatchKeyEventでcaptureEnabled時のみ音量キー(repeatCount==0/ACTION_UP)を捕捉消費すること (AC-RD-31)", () => {
    const mainActivityPath = path.resolve(
      repoRoot,
      "android/app/src/main/java/com/highsoar/exlibris/MainActivity.java",
    );
    const mainActivity = fs.readFileSync(mainActivityPath, "utf8");

    const registerIdx = mainActivity.indexOf(
      "registerPlugin(VolumeKeyPlugin.class);",
    );
    const superOnCreateIdx = mainActivity.indexOf(
      "super.onCreate(savedInstanceState);",
    );
    expect(registerIdx).toBeGreaterThan(-1);
    expect(superOnCreateIdx).toBeGreaterThan(registerIdx);

    expect(mainActivity).toContain("import android.view.KeyEvent;");
    expect(mainActivity).toContain("public boolean dispatchKeyEvent(KeyEvent");
    expect(mainActivity).toContain("KeyEvent.KEYCODE_VOLUME_UP");
    expect(mainActivity).toContain("KeyEvent.KEYCODE_VOLUME_DOWN");
    expect(mainActivity).toContain("VolumeKeyPlugin.isCaptureEnabled()");
    expect(mainActivity).toContain("KeyEvent.ACTION_DOWN");
    expect(mainActivity).toContain("getRepeatCount() == 0");
    expect(mainActivity).toContain("VolumeKeyPlugin.emitVolumeKey(");
    expect(mainActivity).toContain('"up"');
    expect(mainActivity).toContain('"down"');
    expect(mainActivity).toContain("KeyEvent.ACTION_UP");
    expect(mainActivity).toContain("return true;");
    expect(mainActivity).toContain("return super.dispatchKeyEvent(event);");
  });

  it("ci.yml が vrt-and-e2e を廃止し storybook-vrt (2シャード) と playwright-it (4シャード) を node:24-bookworm 上で並列実行し quality-gate が全ジョブを needs すること", () => {
    const ci = fs.readFileSync(
      path.resolve(repoRoot, ".github/workflows/ci.yml"),
      "utf8",
    );

    expect(ci).not.toContain("vrt-and-e2e:");

    const storybookIdx = ci.indexOf("  storybook-vrt:");
    const playwrightItIdx = ci.indexOf("  playwright-it:");
    const androidCompileIdx = ci.indexOf("  android-compile:");
    const qualityGateIdx = ci.indexOf("  quality-gate:");

    expect(storybookIdx).toBeGreaterThan(-1);
    expect(playwrightItIdx).toBeGreaterThan(storybookIdx);
    expect(androidCompileIdx).toBeGreaterThan(playwrightItIdx);
    expect(qualityGateIdx).toBeGreaterThan(androidCompileIdx);

    const storybookSection = ci.slice(storybookIdx, playwrightItIdx);
    expect(storybookSection).toContain(
      "name: Storybook VRT (Shard ${{ matrix.shard }}/2)",
    );
    expect(storybookSection).toContain("needs: [detect-changes]");
    expect(storybookSection).toContain(
      "if: needs.detect-changes.outputs.has_code != 'false'",
    );
    expect(storybookSection).toContain("image: node:24-bookworm");
    expect(storybookSection).toContain("fail-fast: false");
    expect(storybookSection).toContain("shard: [1, 2]");
    expect(storybookSection).toContain("fonts-dejavu-core");
    expect(storybookSection).toContain("fonts-noto-cjk");
    expect(storybookSection).toContain("fontconfig");
    expect(storybookSection).toContain("actions/cache@v4");
    expect(storybookSection).toContain(
      "npx playwright install --with-deps chromium",
    );
    expect(storybookSection).toContain("npm run build-storybook");
    expect(storybookSection).toContain("VRT_SHARD_INDEX: ${{ matrix.shard }}");
    expect(storybookSection).toContain('VRT_SHARD_TOTAL: "2"');
    expect(storybookSection).toContain(
      'npx playwright test -c playwright.vrt.config.ts --shard="${VRT_SHARD_INDEX}/${VRT_SHARD_TOTAL}"',
    );
    expect(storybookSection).toContain(
      "name: vrt-test-results-shard-${{ matrix.shard }}",
    );

    const playwrightItSection = ci.slice(playwrightItIdx, androidCompileIdx);
    expect(playwrightItSection).toContain(
      "name: Playwright IT (Shard ${{ matrix.shard }}/4)",
    );
    expect(playwrightItSection).toContain("needs: [detect-changes]");
    expect(playwrightItSection).toContain(
      "if: needs.detect-changes.outputs.has_code != 'false'",
    );
    expect(playwrightItSection).toContain("image: node:24-bookworm");
    expect(playwrightItSection).toContain("fail-fast: false");
    expect(playwrightItSection).toContain("shard: [1, 2, 3, 4]");
    expect(playwrightItSection).toContain("fonts-dejavu-core");
    expect(playwrightItSection).toContain("fonts-noto-cjk");
    expect(playwrightItSection).toContain("fontconfig");
    expect(playwrightItSection).toContain("actions/cache@v4");
    expect(playwrightItSection).toContain(
      "npx playwright install --with-deps chromium",
    );
    expect(playwrightItSection).toContain("npm run build");
    expect(playwrightItSection).toContain(
      "IT_SHARD_INDEX: ${{ matrix.shard }}",
    );
    expect(playwrightItSection).toContain('IT_SHARD_TOTAL: "4"');
    expect(playwrightItSection).toContain(
      'npx playwright test -c playwright.it.config.ts --shard="${IT_SHARD_INDEX}/${IT_SHARD_TOTAL}"',
    );
    expect(playwrightItSection).toContain(
      "name: playwright-test-results-shard-${{ matrix.shard }}",
    );

    const qualityGateSection = ci.slice(qualityGateIdx);
    expect(qualityGateSection).toContain("name: Lint, Test & Quality Gates");
    expect(qualityGateSection).toMatch(
      /needs:\s*\[\s*detect-changes,\s*lint-and-unit,\s*storybook-vrt,\s*playwright-it,\s*android-compile,?\s*\]/,
    );
    expect(qualityGateSection).toContain("if: always()");
    expect(qualityGateSection).toContain(
      "DETECT_RESULT: ${{ needs.detect-changes.result }}",
    );
    expect(qualityGateSection).toContain(
      "HAS_CODE: ${{ needs.detect-changes.outputs.has_code }}",
    );
    expect(qualityGateSection).toContain(
      "LINT_UNIT_RESULT: ${{ needs.lint-and-unit.result }}",
    );
    expect(qualityGateSection).toContain(
      "STORYBOOK_VRT_RESULT: ${{ needs.storybook-vrt.result }}",
    );
    expect(qualityGateSection).toContain(
      "PLAYWRIGHT_IT_RESULT: ${{ needs.playwright-it.result }}",
    );
    expect(qualityGateSection).toContain(
      "ANDROID_COMPILE_RESULT: ${{ needs.android-compile.result }}",
    );
  });

  it('playwright.it.config.ts が失敗時のみスクリーンショットを保存する screenshot: "only-on-failure" を設定していること', () => {
    const itConfig = fs.readFileSync(
      path.resolve(repoRoot, "playwright.it.config.ts"),
      "utf8",
    );

    expect(itConfig).toMatch(/screenshot:\s*"only-on-failure"/);
    expect(itConfig).not.toMatch(/screenshot:\s*"on"/);
  });

  it("AndroidManifest.xml が Auto Backup / D2D 転送遮断属性を設定し 2 権限のみを維持すること", () => {
    const manifestPath = path.resolve(
      repoRoot,
      "android/app/src/main/AndroidManifest.xml",
    );
    const manifest = fs.readFileSync(manifestPath, "utf8");

    expect(manifest).toContain(
      'xmlns:tools="http://schemas.android.com/tools"',
    );
    expect(manifest).toContain('android:allowBackup="false"');
    expect(manifest).not.toContain('android:allowBackup="true"');
    expect(manifest).toContain(
      'android:dataExtractionRules="@xml/data_extraction_rules"',
    );
    expect(manifest).toContain('tools:targetApi="31"');
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"');
    expect(manifest).toContain("android.permission.INTERNET");
    expect(manifest).toContain("android.permission.ACCESS_NETWORK_STATE");
    expect(manifest.match(/<uses-permission\b/g)?.length ?? 0).toBe(2);
  });

  it("data_extraction_rules.xml および backup_rules.xml が全 5 ドメインを除外していること", () => {
    const requiredDomains = [
      "root",
      "file",
      "database",
      "sharedpref",
      "external",
    ];

    const dataExtractionPath = path.resolve(
      repoRoot,
      "android/app/src/main/res/xml/data_extraction_rules.xml",
    );
    expect(fs.existsSync(dataExtractionPath)).toBe(true);
    const dataExtractionXml = fs.readFileSync(dataExtractionPath, "utf8");
    expect(dataExtractionXml).toContain("<data-extraction-rules>");

    const cloudBackupMatch = dataExtractionXml.match(
      /<cloud-backup\b[^>]*>([\s\S]*?)<\/cloud-backup>/,
    );
    expect(cloudBackupMatch).not.toBeNull();
    const deviceTransferMatch = dataExtractionXml.match(
      /<device-transfer\b[^>]*>([\s\S]*?)<\/device-transfer>/,
    );
    expect(deviceTransferMatch).not.toBeNull();

    for (const domain of requiredDomains) {
      const pattern = new RegExp(
        `<exclude\\s+domain="${domain}"\\s+path="\\."\\s*/>`,
      );
      expect(cloudBackupMatch![1]).toMatch(pattern);
      expect(deviceTransferMatch![1]).toMatch(pattern);
    }

    const backupRulesPath = path.resolve(
      repoRoot,
      "android/app/src/main/res/xml/backup_rules.xml",
    );
    expect(fs.existsSync(backupRulesPath)).toBe(true);
    const backupRulesXml = fs.readFileSync(backupRulesPath, "utf8");
    const fullBackupMatch = backupRulesXml.match(
      /<full-backup-content\b[^>]*>([\s\S]*?)<\/full-backup-content>/,
    );
    expect(fullBackupMatch).not.toBeNull();

    for (const domain of requiredDomains) {
      const pattern = new RegExp(
        `<exclude\\s+domain="${domain}"\\s+path="\\."\\s*/>`,
      );
      expect(fullBackupMatch![1]).toMatch(pattern);
    }
  });

  it("capacitor.config.ts が server 設定を追加せず現行 WebView Origin (https://localhost) を固定維持していること", () => {
    expect(capacitorConfig.server).toBeUndefined();
    const configSource = fs.readFileSync(
      path.resolve(repoRoot, "capacitor.config.ts"),
      "utf8",
    );
    expect(configSource).not.toMatch(/\bhostname\s*:/);
    expect(configSource).not.toMatch(/\bandroidScheme\s*:/);
  });
});
