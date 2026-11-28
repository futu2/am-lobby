{
  description = "AM游戏大厅 (AM Game Lobby) — cross-platform launcher";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f:
        nixpkgs.lib.genAttrs systems (system:
          f (import nixpkgs {
            inherit system;
            config.allowUnfree = true;
          }));
    in
    {
      packages = forAllSystems (pkgs:
        let
          inherit (pkgs) lib;
          rid = if pkgs.stdenv.hostPlatform.isAarch64 then "linux-arm64" else "linux-x64";

          am-lobby = pkgs.stdenv.mkDerivation (finalAttrs: {
            pname = "am-lobby";
            version = "2.0.0";

            src = ./.;

            nativeBuildInputs = [ pkgs.dotnet-sdk_10 pkgs.makeWrapper ];

            DOTNET_CLI_TELEMETRY_OPTOUT = "1";
            DOTNET_NOLOGO = "1";
            DOTNET_SKIP_FIRST_TIME_EXPERIENCE = "1";

            # Nix's fixupPhase runs binutils over everything it recognises. .NET
            # assemblies are PE/COFF files that binutils will rewrite, corrupting the
            # PE machine field so CoreCLR then fails with 0x8007000B "incorrect
            # format". Nothing here is ELF, so the standard fixup is skipped.
            dontStrip = true;
            dontPatchELF = true;
            dontPatchShebangs = true;

            buildPhase = ''
              runHook preBuild
              export HOME=$TMPDIR
              dotnet publish src/AmLobby/AmLobby.csproj \
                -c Release -r ${rid} \
                --self-contained true \
                -p:PublishSingleFile=true \
                -p:IncludeNativeLibrariesForSelfExtract=true \
                -p:EnableCompressionInSingleFile=true \
                -p:DebugType=none \
                --nologo -o out
              runHook postBuild
            '';

            installPhase = ''
              runHook preInstall
              mkdir -p $out/libexec/am-lobby $out/bin
              cp -r out/. $out/libexec/am-lobby/
              makeWrapper $out/libexec/am-lobby/am-lobby $out/bin/am-lobby \
                --prefix PATH : ${lib.makeBinPath (with pkgs; [ xdg-utils ])}
              runHook postInstall
            '';

            meta = {
              description = "AM游戏大厅 — Dota 2 custom-game lobby launcher";
              homepage = "https://github.com/futu2/am-lobby";
              # A clean-room Linux/Windows implementation; the *web UI assets*
              # remain the vendor's property, so this must not be redistributed
              # as free software.
              license = lib.licenses.unfreeRedistributable;
              platforms = [ "x86_64-linux" "aarch64-linux" ];
              mainProgram = "am-lobby";
            };
          });
        in
        {
          inherit am-lobby;
          default = am-lobby;
        });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program =
            "${self.packages.${pkgs.stdenv.hostPlatform.system}.am-lobby}/bin/am-lobby";
        };
      });

      nixosModules.default = { config, lib, pkgs, ... }:
        let
          cfg = config.services.am-lobby;
          pkg = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        in
        {
          options.services.am-lobby = {
            enable = lib.mkEnableOption "the AM游戏大厅 launcher";

            port = lib.mkOption {
              type = lib.types.port;
              default = 0;
              description = "Loopback port for the local UI server; 0 picks a free port.";
            };
          };

          config = lib.mkIf cfg.enable {
            environment.systemPackages = [ pkg ];
            environment.sessionVariables = lib.mkIf (cfg.port != 0) {
              LOBBY_CLIENT_PORT = toString cfg.port;
            };
          };
        };

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = [ pkgs.dotnet-sdk_10 pkgs.ilspycmd pkgs.zip ];
          DOTNET_CLI_TELEMETRY_OPTOUT = "1";
          DOTNET_NOLOGO = "1";
        };
      });
    };
}
