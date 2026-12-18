{
  description = "CLI, TUI and agent skill for Google Messages for web (Playwright + Effect)";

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
    in
    {
      packages = forEachSystem (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.buildNpmPackage {
            pname = "google-messages-cli";
            version = "0.1.0";
            # Only the files the build needs: never copy stray profiles or local settings
            # into the (world-readable) Nix store.
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [
                ./src
                ./skill
                ./package.json
                ./package-lock.json
                ./tsconfig.json
                ./tsconfig.build.json
              ];
            };
            # Recompute after changing package-lock.json:
            #   nix develop -c prefetch-npm-deps package-lock.json
            npmDepsHash = "sha256-Eq+EAuVlQJpkIsjoalTMCaceEWUW3ZBSObs6508Woc8=";

            nativeBuildInputs = [ pkgs.makeWrapper ];
            doCheck = true;
            checkPhase = ''
              runHook preCheck
              npx vitest run
              runHook postCheck
            '';

            postInstall = ''
              mkdir -p $out/share/skills
              cp -r skill/google-messages $out/share/skills/google-messages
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
