---
title: 下载
---

# 下载 SPlayer-Next

<DownloadPage />

## 更新通道

可在 **设置 → 关于软件 → 更新通道** 中切换通道，应用不会自动降级，只有新通道发布更高版本时才会收到更新

- **正式版（Stable）** 只接收正式发布的版本，例如 `1.2.0`
- **Beta** 接收预览版和后续正式版，例如 `1.3.0-beta.1` 和 `1.3.0`，每周从最新的 Nightly 发布预览版，相同提交不重复发布
- **Nightly** 接收开发分支的最新构建，例如 `1.3.0-nightly.1100`，每天检查一次，有新提交时才会构建

## 其他获取方式

- 在 [GitHub Releases](https://github.com/SPlayer-Dev/SPlayer-Next/releases) 查看历史版本
- 登录 GitHub 后可在 [GitHub Actions](https://github.com/SPlayer-Dev/SPlayer-Next/actions) 下载工作流构建产物

## 安装提示

- **Windows** 推荐使用支持自动更新的安装版，使用便携版时请先完整解压 ZIP，再运行 `SPlayer-Next.exe`
- **macOS** 首次打开若提示「应用已损坏」或无法验证，请参考 [Mac 应用显示已损坏](/troubleshooting/macos-damaged)
- **Linux** 不确定安装包格式时可选 AppImage，遇到沙箱问题请参考 [Ubuntu 沙箱启动失败](/troubleshooting/ubuntu-sandbox)

## Linux 安装

### Arch Linux

本软件现已收录于 [Arch Linux 中文社区仓库](https://www.archlinuxcn.org/archlinux-cn-repo-and-mirror/)

若还未配置 Arch Linux 中文社区仓库，前往 [Wiki](https://wiki.archlinuxcn.org/zh/Arch_Linux_%E4%B8%AD%E6%96%87%E7%A4%BE%E5%8C%BA%E4%BB%93%E5%BA%93) 进行配置

若已配置，可直接安装：

```bash
sudo pacman -S splayer-next
```

该仓库另提供调试符号包，排查崩溃时可用：

```bash
sudo pacman -S splayer-next-debug
```

> [!IMPORTANT]
> 如果遇到软件包过期（out-of-date）或者打包问题造成的运行错误，**请不要在本项目仓库反馈，而是向 Arch Linux 中文社区仓库反馈**
>
> 前往 [此处](https://github.com/archlinuxcn/repo/issues/new/choose) 建立 issue
>
> 或者向软件包维护者[发送邮件](mailto:nlsdt@archlinuxcn.org)\<nlsdt@archlinuxcn.org>进行反馈

### Linux 安装包选择

| 格式     | 适用发行版                   |
| -------- | ---------------------------- |
| AppImage | 通用 Linux，无需安装         |
| deb      | Debian、Ubuntu、Linux Mint   |
| rpm      | Fedora、RHEL、openSUSE       |
| pacman   | Manjaro                      |
| tar.gz   | 通用压缩包，适合手动解压运行 |

```bash
# AppImage
chmod +x ./splayer-next-*.AppImage
./splayer-next-*.AppImage # 直接运行
./splayer-next-*.AppImage --appimage-extract # 或解压到 squashfs-root 目录

# deb
sudo apt install ./splayer-next-*.deb

# rpm
sudo dnf install ./splayer-next-*.rpm # Fedora
sudo zypper install ./splayer-next-*.rpm # openSUSE

# pacman
sudo pacman -U ./splayer-next-*.pacman

# 压缩包
tar -xzf ./splayer-next-*.tar.gz
cd splayer-next-*/
./SPlayer-Next
```
