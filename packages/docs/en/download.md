---
title: Download
---

# Download SPlayer-Next

<DownloadPage />

## Release channels

Choose **Settings → About → Update Channel** to switch channels. Switching never downgrades the app automatically. Updates resume when your chosen channel publishes a higher version.

- **Stable** receives only stable releases such as `1.2.0`.
- **Beta Preview** receives previews and subsequent stable releases such as `1.3.0-beta.1` and `1.3.0`.
- **Nightly Build** receives development builds such as `1.3.0-nightly.1100`.

Nightly builds run daily when the development branch has new commits. Each week, the latest Nightly is promoted to Beta if that commit has not already been released as a Beta.

## Other sources

- Browse previous versions on [GitHub Releases](https://github.com/SPlayer-Dev/SPlayer-Next/releases).
- Sign in to GitHub to download development builds from [GitHub Actions](https://github.com/SPlayer-Dev/SPlayer-Next/actions).

## Installation notes

- **Windows** users can choose the installer for automatic updates. For the portable build, extract the entire ZIP before running `SPlayer-Next.exe`.
- **macOS** users who see a warning that the app is damaged or cannot be verified can follow the [macOS troubleshooting guide](/en/troubleshooting/macos-damaged).
- **Linux** users can choose AppImage when unsure which package to use. For sandbox errors, see [Ubuntu sandbox startup failure](/en/troubleshooting/ubuntu-sandbox).

## Linux installation

### Arch Linux

SPlayer-Next is now available in the [Arch Linux Chinese Community Repository](https://www.archlinuxcn.org/archlinux-cn-repo-and-mirror/).

If the repository is not configured yet, follow the [wiki](https://wiki.archlinuxcn.org/zh/Arch_Linux_%E4%B8%AD%E6%96%87%E7%A4%BE%E5%8C%BA%E4%BB%93%E5%BA%93) to set it up.

Once configured, install it directly:

```bash
sudo pacman -S splayer-next
```

The repository also provides a debug symbols package, useful when investigating crashes:

```bash
sudo pacman -S splayer-next-debug
```

> [!IMPORTANT]
> If the package is out of date, or you run into an error caused by packaging, **please do not report it in this project's repository, but to the Arch Linux Chinese Community Repository**.
> Open an issue [here](https://github.com/archlinuxcn/repo/issues/new/choose), or [email the package maintainer](mailto:nlsdt@archlinuxcn.org).

### Linux package formats

| Format   | Distributions                                    |
| -------- | ------------------------------------------------ |
| AppImage | Distribution-independent; no installation needed |
| deb      | Debian, Ubuntu, Linux Mint                       |
| rpm      | Fedora, RHEL, openSUSE                           |
| pacman   | Manjaro                                          |
| tar.gz   | Generic archive for manual extraction            |

```bash
# AppImage
chmod +x ./splayer-next-*.AppImage
./splayer-next-*.AppImage
./splayer-next-*.AppImage --appimage-extract

# deb
sudo apt install ./splayer-next-*.deb

# rpm
sudo dnf install ./splayer-next-*.rpm
sudo zypper install ./splayer-next-*.rpm

# pacman
sudo pacman -U ./splayer-next-*.pacman

# Archive
tar -xzf ./splayer-next-*.tar.gz
cd splayer-next-*/
./SPlayer-Next
```
