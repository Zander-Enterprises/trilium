# Desktop Installation
To install Trilium on your desktop, follow these steps:

1.  **Download the Latest Release**: Obtain the appropriate binary release for your operating system from the [latest release page](https://github.com/TriliumNext/Trilium/releases/latest) on GitHub.
2.  **Extract the Package**: Unzip the downloaded package to a location of your choice.
3.  **Run the Application**: Launch Trilium by executing the `trilium` executable found within the unzipped folder.

On Ubuntu 23.10 and later, the Linux `.zip` archive needs an extra setup step before it starts; see <a class="reference-link" href="Desktop%20Installation/Troubleshooting.md">Troubleshooting</a>. The `.deb` package and the Flathub version work without it.

## Installing from Flathub

On Linux, Trilium is also available on [Flathub](https://flathub.org/en/apps/org.triliumnotes.Trilium), for both x86\_64 and ARM (aarch64). Install it from your software center (e.g. GNOME Software or KDE Discover), or from a terminal:

```sh
flatpak install flathub org.triliumnotes.Trilium
```

Updates arrive through the software center or `flatpak update`, like any other Flatpak.

The Flathub version runs in a sandbox and keeps its [data directory](Data%20directory.md) in `~/.var/app/org.triliumnotes.Trilium/data/trilium-data`. It cannot see the data directory of a `.deb`, `.rpm`, AppImage or `.zip` installation (`~/.local/share/trilium-data`), so it starts with an empty database. To bring existing notes over:

1.  Close Trilium, in both the old installation and the Flatpak.
2.  Copy the old data directory into the sandbox:
    
    ```sh
    mkdir -p ~/.var/app/org.triliumnotes.Trilium/data
    cp -a ~/.local/share/trilium-data ~/.var/app/org.triliumnotes.Trilium/data/
    ```
3.  Start the Flatpak version.

If `~/.var/app/org.triliumnotes.Trilium/data/trilium-data` already exists because the Flatpak version was started before, remove or rename it first.

The sandbox also hides the command-line tools that the [subscription-based AI providers](../AI/Providers/Subscription-based%20providers.md) run (Claude Code, GitHub Copilot, OpenAI Codex, Google Antigravity); that page describes the permission that lets the Flatpak start them.

## Installing Desk from your server

A server that runs Desk also hands out the desktop application for Linux. To install it, run this command with the address of the server, as a normal user:

```sh
curl -fsS https://your-server/api/desk-update/install.sh | bash
```

Desk is installed in `~/.local/share/desk` and uses the usual [data directory](Data%20directory.md), so the notes that are already on the computer stay. Its menu entry takes the place of the one from a system package.

From then on Desk updates itself. When the server has a new version, a notification offers _Update and restart_, which downloads and installs it and starts Desk again. The version before it stays in `~/.local/share/desk/versions`. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications.md">Notifications</a>.

### Desk on an Android phone

[Pocket Trilium](https://github.com/Nriver/pocket-trilium) can run Desk instead of Trilium. When it asks for the version of Trilium, press _Custom Trilium_ → _Online URL_ and enter the address of the package on your server:

```
https://your-server/api/desk-update/desk-android-arm64.tar.xz
```

To update Desk on the phone, turn on _Upgrade Trilium_ under _Control_ → _Global Settings_ in Pocket Trilium, restart it and enter the same address. The notes on the phone stay.

## Updating the AppImage

The Linux AppImage does not update itself. An AppImage manager such as [AppManager](https://github.com/kem-a/AppManager) or [AppImageUpdate](https://github.com/AppImageCommunity/AppImageUpdate) can do it for you: a stable AppImage updates to the next stable release, and a nightly AppImage to the next nightly build. They download only the parts of the AppImage that changed.

## Startup Scripts

Trilium offers various startup scripts to customize your experience:

*   `trilium-no-cert-check`: Starts Trilium without validating [TLS certificates](Server%20Installation/HTTPS%20\(TLS\).md), useful if connecting to a server with a self-signed certificate.
    *   Alternatively, set the `NODE_TLS_REJECT_UNAUTHORIZED=0` environment variable before starting Trilium.
*   `trilium-portable`: Launches Trilium in portable mode, where the [data directory](Data%20directory.md) is created within the application's directory, making it easy to move the entire setup. Electron's internal data (caches, dictionaries, etc.) is also stored within the data directory, so no files are written to the system's roaming profile.
*   `trilium-safe-mode`: Boots Trilium in "safe mode," disabling any startup scripts that might cause the application to crash.

## Synchronization

For Trilium desktop users who wish to synchronize their data with a server instance, refer to the <a class="reference-link" href="Synchronization.md">Synchronization</a> guide for detailed instructions.