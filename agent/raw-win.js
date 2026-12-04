'use strict';
// Windows printeriga (USB yoki Windows'ga o'rnatilgan) ESC/POS baytlarini o'zgartirmasdan (RAW) yuborish.
// winspool.drv → OpenPrinter / StartDocPrinter(RAW) / WritePrinter. PowerShell yordamchi skripti userData'ga yoziladi.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');

const PS = String.raw`param([string]$Printer, [string]$DataPath, [string]$Title = 'Oqtosh')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class OqRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DocInfo {
    [MarshalAs(UnmanagedType.LPWStr)] public string Name;
    [MarshalAs(UnmanagedType.LPWStr)] public string Output;
    [MarshalAs(UnmanagedType.LPWStr)] public string DataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr handle, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DocInfo info);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)]
  static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);
  public static string Send(string printer, byte[] data, string title) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "printer ochilmadi (" + Marshal.GetLastWin32Error() + ")";
    try {
      DocInfo di = new DocInfo();
      di.Name = title;
      di.DataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) return "chek boshlanmadi (" + Marshal.GetLastWin32Error() + ")";
      try {
        StartPagePrinter(h);
        int written;
        bool ok = WritePrinter(h, data, data.Length, out written);
        EndPagePrinter(h);
        if (!ok || written != data.Length) return "printerga yozilmadi (" + Marshal.GetLastWin32Error() + ")";
      } finally {
        EndDocPrinter(h);
      }
      return "";
    } finally {
      ClosePrinter(h);
    }
  }
}
'@
$bytes = [IO.File]::ReadAllBytes($DataPath)
$err = [OqRawPrint]::Send($Printer, $bytes, $Title)
if ($err) { [Console]::Error.WriteLine($err); exit 2 }
exit 0
`;

// Doimiy yordamchi: PowerShell bir marta ishga tushadi va C# qismini bir marta kompilyatsiya qiladi, keyin har chek
// uchun stdin'dan bitta qator oladi (printer|sarlavha|ma'lumot — har biri base64) va "OK" / "ERR ..." qaytaradi.
// Oldin har chekda yangi PowerShell + kompilyatsiya — 2–5 soniya edi; endi ~0,1 soniya.
const SERVER = String.raw`$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
. $PSScriptRoot\raw-print-type.ps1
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  try {
    $parts = $line.Split('|')
    $name = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[0]))
    $title = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[1]))
    $bytes = [Convert]::FromBase64String($parts[2])
    $err = [OqRawPrint]::Send($name, $bytes, $title)
    if ($err) { [Console]::Out.WriteLine('ERR ' + $err) } else { [Console]::Out.WriteLine('OK') }
  } catch {
    [Console]::Out.WriteLine('ERR ' + ($_.Exception.Message -replace '[\r\n]+', ' '))
  }
  [Console]::Out.Flush()
}
`;

const JOB_TIMEOUT_MS = 30_000;
const START_TIMEOUT_MS = 30_000;

// cmd — sinov uchun (Linux'da soxta yordamchi); Windows'da powershell.exe
function makeRawPrint(dir, { cmd = 'powershell.exe', args = null } = {}) {
  const script = path.join(dir, 'raw-print.ps1');
  const typeFile = path.join(dir, 'raw-print-type.ps1');
  const serverFile = path.join(dir, 'raw-print-server.ps1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(script, PS.replace(/\n/g, '\r\n'), 'utf8');
  // C# turi alohida faylda — ham bir martalik skript, ham doimiy yordamchi ishlatadi
  const typeDef = PS.slice(PS.indexOf('Add-Type'), PS.indexOf("'@") + 2);
  fs.writeFileSync(typeFile, typeDef.replace(/\n/g, '\r\n'), 'utf8');
  fs.writeFileSync(serverFile, SERVER.replace(/\n/g, '\r\n'), 'utf8');

  // eski usul (yordamchi ishlamasa): har chek uchun alohida PowerShell
  const once = (printer, data, title) => new Promise((resolve, reject) => {
    const tmp = path.join(os.tmpdir(), `oqtosh-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`);
    fs.writeFileSync(tmp, data);
    execFile(cmd, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Printer', printer, '-DataPath', tmp, '-Title', title],
      { timeout: 30_000, windowsHide: true }, (err, stdout, stderr) => {
        fs.rm(tmp, { force: true }, () => {});
        if (err) reject(new Error(String(stderr || err.message).trim().split(/\r?\n/).pop() || 'printerga yozilmadi'));
        else resolve();
      });
  });

  let proc = null;
  let ready = null; // Promise — yordamchi tayyor
  let buf = '';
  let waiting = null; // { resolve, reject, timer } — joriy chek javobi
  let chain = Promise.resolve(); // cheklar navbat bilan
  let failsInRow = 0;

  const kill = (why) => {
    const p = proc;
    proc = null;
    ready = null;
    buf = '';
    if (waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(why));
      waiting = null;
    }
    try {
      p?.kill();
    } catch {}
  };

  function start() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      let p;
      try {
        p = spawn(cmd, args || ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', serverFile], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        ready = null;
        return reject(e);
      }
      proc = p;
      const startTimer = setTimeout(() => {
        if (proc === p) kill('printer yordamchisi ishga tushmadi');
        reject(new Error('printer yordamchisi ishga tushmadi'));
      }, START_TIMEOUT_MS);
      let started = false;
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', (chunk) => {
        if (proc !== p) return;
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '').trim();
          buf = buf.slice(nl + 1);
          if (!started) {
            if (line === 'READY') {
              started = true;
              clearTimeout(startTimer);
              resolve();
            }
            continue;
          }
          if (!waiting) continue;
          const w = waiting;
          waiting = null;
          clearTimeout(w.timer);
          if (line === 'OK') w.resolve();
          else w.reject(new Error(line.replace(/^ERR\s*/, '') || 'printerga yozilmadi'));
        }
      });
      p.stderr.on('data', () => {});
      p.stdin.on('error', () => {});
      p.on('error', (e) => {
        clearTimeout(startTimer);
        if (proc === p) kill(e.message);
        reject(e);
      });
      p.on('exit', () => {
        clearTimeout(startTimer);
        if (proc === p) kill('printer yordamchisi to‘xtadi');
        reject(new Error('printer yordamchisi to‘xtadi'));
      });
    });
    ready.catch(() => {});
    return ready;
  }

  const down = (e) => Object.assign(e instanceof Error ? e : new Error(String(e)), { helperDown: true });
  const viaHelper = async (printer, data, title) => {
    try {
      await start();
    } catch (e) {
      throw down(e);
    }
    const p = proc;
    if (!p) throw down(new Error('printer yordamchisi yo‘q'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waiting?.timer === timer) kill('printer javob bermadi (30 soniya)');
      }, JOB_TIMEOUT_MS);
      waiting = { resolve, reject, timer };
      const b64 = (x) => Buffer.from(x).toString('base64');
      p.stdin.write(`${b64(String(printer))}|${b64(title)}|${b64(data)}\n`);
    });
  };

  const rawPrint = (printer, data, title = 'Oqtosh') => {
    const t = String(title).replace(/[^\x20-\x7e]/g, '').slice(0, 60) || 'Oqtosh';
    const job = chain.then(async () => {
      if (failsInRow < 3) {
        try {
          await viaHelper(printer, data, t);
          failsInRow = 0;
          return;
        } catch (e) {
          // chek yordamchiga yuborilgan (printer xatosi yoki javob kelmadi) — qayta yuborilmaydi (ikki marta chiqmasin)
          if (!e.helperDown) throw e;
          failsInRow++; // yordamchi ishga tushmadi — eski usul bilan
        }
      }
      await once(printer, data, t);
    });
    chain = job.catch(() => {});
    return job;
  };
  // dastur ishga tushganda oldindan tayyorlab qo'yamiz — birinchi chek ham tez chiqsin
  rawPrint.warm = () => start().catch(() => {});
  rawPrint.stop = () => kill('to‘xtatildi');
  return rawPrint;
}

module.exports = { makeRawPrint };
