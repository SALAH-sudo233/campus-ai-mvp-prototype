"""校园行本机安装自检；不复制主机 profile，不写入凭据。"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import shlex
import shutil
import subprocess
import sys

import dsh_kernel

PINNED_VERSION = dsh_kernel.PINNED_VERSION
NPM_PACKAGE = "@deepseek-ai/dsh@" + PINNED_VERSION
DEFAULT_LOCAL_HOME = os.environ.get(
    "CAMPUS_LOCAL_HOME", str(pathlib.Path.home() / ".campus-local"))
_SUBDIRS = ("assignment", "qa", "teacher")


class InstallError(Exception):
    pass


def check_dsh() -> dict:
    """检查本机 DSH 安装与固定版本（只读 package.json，不动任何凭据）。"""
    installed = dsh_kernel.dsh_version(local=True)
    present = installed not in ("unknown", "", None)
    return {"present": present,
            "installed_version": installed,
            "pinned_version": PINNED_VERSION,
            "matches": dsh_kernel.verify_pinned(installed),
            "binary": str(dsh_kernel.LOCAL_DSH_BIN),
            "install_command": "npm install --prefix " + shlex.quote(str(dsh_kernel.LOCAL_INSTALL_ROOT)) + " " + NPM_PACKAGE}


def check_credentials() -> dict:
    """仅验证环境注入的格式，不回显、不持久化凭据。"""
    pat = os.environ.get("CAMPUS_PAT", "")
    member = os.environ.get("CAMPUS_MEMBER_KEY") or os.environ.get("UNIFIED_MODELS_KEY") or ""
    pat_ok = pat.startswith("cpat_") and not any(c.isspace() for c in pat)
    member_ok = bool(member) and not any(c.isspace() for c in member)
    return {"platform_token_present": pat_ok, "member_key_present": member_ok,
            "note": "凭据仅经环境变量受控注入，安装器仅检查格式，不回显、不写入本机明文。"}


def init_local_home(base: str | None = None, *, profile: bool = True) -> dict:
    """幂等初始化本机目录；profile 在运行时按 preflight 模型独立生成。"""
    root = pathlib.Path(base or DEFAULT_LOCAL_HOME)
    root.mkdir(parents=True, exist_ok=True)
    for sub in _SUBDIRS:
        (root / sub).mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(root, 0o700)
    except OSError:
        pass

    # Profiles are generated per authenticated task with the preflight model.
    return {"local_home": str(root), "subdirs": list(_SUBDIRS),
            "profile": "generated_per_task" if profile else "skipped"}



def doctor(base: str | None = None) -> dict:
    """汇总自检：DSH 版本、凭据注入、本机目录。供安装后快速核验。"""
    dsh = check_dsh()
    creds = check_credentials()
    root = pathlib.Path(base or DEFAULT_LOCAL_HOME)
    ready = dsh["matches"] and pathlib.Path(dsh["binary"]).is_file() and root.is_dir()
    ready = ready and creds["platform_token_present"] and creds["member_key_present"]
    return {"dsh": dsh, "credentials": creds,
            "local_home_exists": root.is_dir(), "ready": ready}


def install(base=None):
    """Install only the pinned client in the calling user's private directory."""
    npm = shutil.which("npm")
    if not npm:
        raise InstallError("请安装 Node.js 与 npm 后再运行")
    init_local_home(base)
    if not check_dsh()["matches"] or not dsh_kernel.LOCAL_DSH_BIN.is_file():
        root = dsh_kernel.LOCAL_INSTALL_ROOT
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        env = {k:os.environ[k] for k in ("PATH","HOME","USERPROFILE","SYSTEMROOT","TEMP","TMP")
               if k in os.environ}
        try:
            subprocess.run([npm, "install", "--prefix", str(root), "--no-audit", "--no-fund",
                            "--ignore-scripts", "--save-exact", NPM_PACKAGE],
                           check=True, env=env, capture_output=True, timeout=300)
        except (OSError, subprocess.SubprocessError):
            raise InstallError("安装失败，请检查 npm 网络与目录权限")
        if not check_dsh()["matches"] or not dsh_kernel.LOCAL_DSH_BIN.is_file():
            raise InstallError("安装结果与指定的 DSH 版本不匹配")
    return doctor(base)


def gui(base=None):
    try:
        import tkinter as tk
        from tkinter import messagebox
        window = tk.Tk()
    except (ImportError, RuntimeError):
        raise InstallError("当前系统缺少图形工具，可运行 python3 campus_install.py install")
    except Exception as exc:
        if type(exc).__name__ != "TclError":
            raise
        raise InstallError("当前系统没有可用图形环境，可运行 python3 campus_install.py install")
    window.title("校园行 · 本机教学助手")
    label = tk.StringVar()

    def refresh():
        result = doctor(base)
        creds = result["credentials"]
        state = lambda value: "已就绪" if value else "待配置"
        label.set("DSH " + PINNED_VERSION + "　" + state(result["dsh"]["matches"]) +
                  "\n平台访问　" + state(creds["platform_token_present"]) +
                  "\n模型网关　" + state(creds["member_key_present"]))

    def start():
        button.configure(state="disabled",text="正在安装…")
        window.update_idletasks()
        try:
            install(base)
            messagebox.showinfo("校园行", "客户端安装完成，请检查平台访问和模型网关配置。")
        except (OSError, InstallError) as err:
            messagebox.showerror("校园行", str(err) if isinstance(err,InstallError) else "安装目录不可用")
        finally:
            button.configure(state="normal",text="安装或修复")
            refresh()
    tk.Label(window, text="本机教学助手", font=("",18,"bold")).pack(pady=14)
    tk.Label(window, textvariable=label, justify="left").pack(padx=45,pady=10)
    tk.Label(window, text="使用 npm 安装固定版本，凭据由系统环境提供。").pack(padx=20)
    button = tk.Button(window, text="安装或修复", command=start)
    button.pack(pady=15)
    refresh()
    window.mainloop()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="campus_install",
                                     description=__doc__.splitlines()[0])
    parser.add_argument("command", nargs="?", default="doctor",
                        choices=("check", "init", "doctor", "install", "gui"))
    parser.add_argument("--local-home", default=None)
    parser.add_argument("--no-profile", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.command == "gui":
            gui(args.local_home)
            return 0
        if args.command == "install":
            result = install(args.local_home)
        elif args.command == "check":
            result = {"dsh": check_dsh(), "credentials": check_credentials()}
        elif args.command == "init":
            result = init_local_home(args.local_home, profile=not args.no_profile)
        else:
            result = doctor(args.local_home)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0
    except InstallError as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
