{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    systems.url = "github:nix-systems/default";
    git-hooks.url = "github:cachix/git-hooks.nix";
    git-hooks.inputs.nixpkgs.follows = "nixpkgs";
  };

  outputs =
    {
      self,
      nixpkgs,
      systems,
      git-hooks,
    }:
    let
      forEachSystem = nixpkgs.lib.genAttrs (import systems);
      # Metadata single source of truth: version and description come from package.json.
      packageJson = builtins.fromJSON (builtins.readFile ./package.json);
    in
    {
      description = packageJson.description;

      packages = forEachSystem (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          # Playwright only launches the browser revision it was released with, so the npm
          # package must match the nixpkgs browsers exactly (pinned in package.json).
          pinnedPlaywright = packageJson.dependencies.playwright-core;
        in
        assert pkgs.lib.assertMsg (pinnedPlaywright == pkgs.playwright-driver.version)
          "package.json pins playwright-core ${pinnedPlaywright} but nixpkgs provides browsers for ${pkgs.playwright-driver.version}: align them (npm install --save-exact playwright-core@${pkgs.playwright-driver.version})";
        {
          # The agent skill as a plain directory (SKILL.md at its root). Where it is linked is up
          # to the consumer and the agent: this flake knows no agent's directories.
          skill = pkgs.runCommand "google-messages-cli-skill" { } ''
            mkdir -p $out
            cp ${./skill/google-messages/SKILL.md} $out/SKILL.md
          '';

          default = pkgs.buildNpmPackage {
            pname = "google-messages-cli";
            # package.json is the single source of truth for the version.
            inherit (packageJson) version;
            # Only the files the build needs: never copy stray profiles or local settings
            # into the (world-readable) Nix store.
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [
                ./src
                ./package.json
                ./package-lock.json
                ./tsconfig.json
                ./tsconfig.build.json
              ];
            };
            # Recompute after changing package-lock.json:
            #   nix develop -c prefetch-npm-deps package-lock.json
            npmDepsHash = "sha256-10mn9BVcgFRTFG8jh2m6wLN0oG7/S+dy6eypHzrt1lI=";

            nativeBuildInputs = [ pkgs.makeWrapper ];
            doCheck = true;
            checkPhase = ''
              runHook preCheck
              npx vitest run
              runHook postCheck
            '';

            postInstall = ''
              # Browsers come from nixpkgs; Playwright must not try to download its own.
              wrapProgram $out/bin/gm \
                --set-default PLAYWRIGHT_BROWSERS_PATH ${pkgs.playwright-driver.browsers} \
                --set-default PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS true
            '';

            doInstallCheck = true;
            installCheckPhase = ''
              runHook preInstallCheck
              $out/bin/gm --help > /dev/null
              runHook postInstallCheck
            '';

            meta = {
              description = "Unofficial CLI to list, read, find and delete Google Messages from the terminal";
              license = pkgs.lib.licenses.mit;
              mainProgram = "gm";
            };
          };
        }
      );

      homeModules.default = import ./nix/hm-module.nix { inherit self; };

      formatter = forEachSystem (system: nixpkgs.legacyPackages.${system}.nixfmt);

      checks = forEachSystem (system: {
        pre-commit-check = git-hooks.lib.${system}.run {
          src = ./.;
          hooks = {
            nixfmt.enable = true;
            ripsecrets.enable = true;
            convco.enable = true;
            prettier = {
              enable = true;
              excludes = [ "package-lock.json" ];
            };
          };
        };
      });

      devShells = forEachSystem (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          inherit (self.checks.${system}.pre-commit-check) shellHook enabledPackages;
        in
        {
          default = pkgs.mkShell {
            inherit shellHook;
            packages = [
              pkgs.nodejs
              pkgs.git
              pkgs.gh
              pkgs.prefetch-npm-deps
            ]
            ++ enabledPackages;
            PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
          };
        }
      );
    };
}
