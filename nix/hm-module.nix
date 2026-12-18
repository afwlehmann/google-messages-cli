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

    skill.enable = lib.mkEnableOption "installing the agent skill into ~/.claude/skills";
  };

  config = lib.mkIf cfg.enable {
    home.packages = [
      (pkgs.writeShellApplication {
        name = "gm";
        text = ''
          exec ${lib.getExe cfg.package} --profile ${lib.escapeShellArg cfg.profileDir} "$@"
        '';
      })
    ];

    home.file = lib.mkIf cfg.skill.enable {
      ".claude/skills/google-messages".source = "${cfg.package}/share/skills/google-messages";
    };
  };
}
