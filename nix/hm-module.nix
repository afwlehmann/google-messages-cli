{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.google-messages;
in
{
  options.programs.google-messages = {
    enable = lib.mkEnableOption "the google-messages-cli CLI/TUI";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "google-messages-cli.packages.\${system}.default";
      description = "The google-messages-cli package to install.";
    };

    profileDir = lib.mkOption {
      type = lib.types.str;
      default = "${config.xdg.dataHome}/google-messages/profile";
      defaultText = lib.literalExpression ''"''${config.xdg.dataHome}/google-messages/profile"'';
      description = ''
        Directory of the persistent browser profile holding the paired session.
        It contains an authenticated session: the CLI creates it with mode 0700.
        Passed to the CLI as `--profile` by the installed wrapper.
      '';
    };

    contactsCommand = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      example = "khard phone --parsable | awk -F '\\t' -v OFS='\\t' '{print $2, $1}'";
      description = ''
        Shell command printing your address book as `name<TAB>number` lines (further columns are
        ignored; khard's `phone --parsable` prints `number<TAB>name<TAB>type`, so swap the
        columns). It enables name completion in the TUI (`i`, Tab), `gm new <name>` and
        `gm contacts`. Written to the configuration file;
        `GOOGLE_MESSAGES_CONTACTS_COMMAND` overrides it.
      '';
    };

    defaultCountryCode = lib.mkOption {
      type = lib.types.nullOr (lib.types.strMatching "\\+[1-9][0-9]{0,2}");
      default = null;
      example = "+49";
      description = ''
        Country code used to turn national numbers (`0170…`) of the address book into
        international ones. Without it such numbers are skipped.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    # The package with the profile baked in. symlinkJoin keeps share/ (shell completions,
    # picked up by Home Manager's bash, zsh and fish integration like for any other package).
    home.packages = [
      (pkgs.symlinkJoin {
        name = "${cfg.package.name}-configured";
        paths = [ cfg.package ];
        nativeBuildInputs = [ pkgs.makeWrapper ];
        postBuild = ''
          wrapProgram $out/bin/gm --add-flags ${lib.escapeShellArg "--profile ${lib.escapeShellArg cfg.profileDir}"}
        '';
        meta.mainProgram = "gm";
      })
    ];

    xdg.configFile."google-messages/config.json" =
      lib.mkIf (cfg.contactsCommand != null || cfg.defaultCountryCode != null)
        {
          text = builtins.toJSON (
            lib.filterAttrs (_: v: v != null) {
              inherit (cfg) contactsCommand defaultCountryCode;
            }
          );
        };
  };
}
