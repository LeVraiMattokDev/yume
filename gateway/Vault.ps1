# Windows PowerShell 5.1. Launch with -NoProfile -STA under the vault account.
[CmdletBinding()]
param([string]$AgentAccount, [switch]$SelfTest, [string]$PreviewPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $SelfTest -and $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Ouvrez le coffre sous un compte standard séparé, sans élévation.'
}
if (-not $SelfTest) {
    if (-not $AgentAccount) { throw 'Indiquez le compte Windows des agents avec -AgentAccount.' }
    $agentSid = [Security.Principal.NTAccount]::new($AgentAccount).Translate([Security.Principal.SecurityIdentifier])
    if ($identity.User.Equals($agentSid)) { throw 'Le coffre et les agents doivent avoir des comptes distincts.' }
    $programs = [Environment]::GetFolderPath('ProgramFiles') + '\'
    if (-not $PSScriptRoot.StartsWith($programs, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Installez le coffre dans Program Files, hors de portée des agents.'
    }
}

# Every program of a desktop can log its keystrokes, whatever account runs the window. "runas" from the
# session of the agents would hand them the key, so the session itself must belong to the vault account.
Add-Type -Namespace YumeVault -Name Session -MemberDefinition @'
[DllImport("wtsapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool WTSQuerySessionInformationW(IntPtr server, int session, int info, out IntPtr buffer, out int bytes);
[DllImport("wtsapi32.dll")]
public static extern void WTSFreeMemory(IntPtr memory);
'@
function Get-SessionText([int]$Info) {
    $buffer = [IntPtr]::Zero
    $bytes = 0
    if (-not [YumeVault.Session]::WTSQuerySessionInformationW([IntPtr]::Zero, -1, $Info, [ref]$buffer, [ref]$bytes)) {
        throw 'Session Windows illisible.'
    }
    try { return [Runtime.InteropServices.Marshal]::PtrToStringUni($buffer) }
    finally { [YumeVault.Session]::WTSFreeMemory($buffer) }
}
function Test-OwnSession([Security.Principal.SecurityIdentifier]$Account) {
    # WTSUserName, then WTSDomainName. Both are empty in the session of the services.
    $user = Get-SessionText 5
    if (-not $user) { return $false }
    $owner = [Security.Principal.NTAccount]::new((Get-SessionText 7), $user)
    try { return $Account.Equals($owner.Translate([Security.Principal.SecurityIdentifier])) }
    catch { throw "Compte de la session Windows introuvable : $owner. Utilisez un compte local." }
}
$ownSession = Test-OwnSession $identity.User
if (-not $SelfTest -and -not $ownSession) {
    throw 'Ouvrez une session Windows avec le compte du coffre. Ne passez pas par runas.'
}
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$vault = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'YumeVault'
if ($SelfTest) {
    $vault = Join-Path ([IO.Path]::GetTempPath()) ('YumeVault-test-' + [Guid]::NewGuid().ToString('N'))
}
[void][IO.Directory]::CreateDirectory($vault)
if ($SelfTest) {
    # A file of an earlier version that everyone may open, to check that it gets closed.
    $open = New-Object Security.AccessControl.FileSecurity
    $open.SetAccessRuleProtection($true, $false)
    $everyone = [Security.Principal.SecurityIdentifier]::new('S-1-1-0')
    $open.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($everyone, 'FullControl', 'Allow'))
    [IO.File]::WriteAllBytes((Join-Path $vault 'grants.sqlite'), [byte[]]@())
    [IO.File]::SetAccessControl((Join-Path $vault 'grants.sqlite'), $open)
}
# This account and the system only, whatever the parent folder allows. New files inherit it. Those already
# there may carry rules of their own, so they get the same ones.
$system = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
$acl = New-Object Security.AccessControl.DirectorySecurity
$fileAcl = New-Object Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true, $false)
$fileAcl.SetAccessRuleProtection($true, $false)
foreach ($sid in $identity.User, $system) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    $fileAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
}
[IO.Directory]::SetAccessControl($vault, $acl)
foreach ($file in [IO.Directory]::GetFiles($vault)) { [IO.File]::SetAccessControl($file, $fileAcl) }
$keyFile = Join-Path $vault 'master.dpapi'
if (-not [IO.File]::Exists($keyFile)) {
    $key = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($key)
        $protected = [Security.Cryptography.ProtectedData]::Protect($key, $null, $scope)
        $file = [IO.File]::Open($keyFile, 'CreateNew', 'Write', 'None')
        try { $file.Write($protected, 0, $protected.Length) } finally { $file.Dispose() }
    } finally {
        [Array]::Clear($key, 0, $key.Length)
        $rng.Dispose()
    }
}

function Invoke-VaultCommand([hashtable]$Payload) {
    $proxy.StandardInput.WriteLine((ConvertTo-Json -InputObject $Payload -Compress))
    $line = $proxy.StandardOutput.ReadLine()
    if (-not $line) { throw 'Proxy arrêté.' }
    $result = ConvertFrom-Json -InputObject $line
    if (-not $result.ok) { throw 'Opération refusée.' }
    return $result.grants
}

function Add-VaultControl($Kind, $Caption, $X, $Y, $Width, $Height) {
    $item = New-Object ("Windows.Forms." + $Kind)
    $item.Text = $Caption
    $item.SetBounds($X, $Y, $Width, $Height)
    $form.Controls.Add($item)
    return $item
}

function Show-VaultGrants {
    $list.Items.Clear()
    foreach ($grant in (Invoke-VaultCommand @{action='/list'})) {
        $end = [DateTimeOffset]::FromUnixTimeMilliseconds($grant.expires).LocalDateTime.ToString('HH:mm:ss')
        $label = '{0} · {1} USD · fin {2}' -f $grant.task, ($grant.remaining / 10000000), $end
        [void]$list.Items.Add([pscustomobject]@{ Label=$label; Id=$grant.id })
    }
    if ($list.Items.Count -gt 0) { $list.SelectedIndex = 0 }
}

$proxy = New-Object Diagnostics.Process
$start = $proxy.StartInfo
$start.FileName = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'nodejs\node.exe'
if ($SelfTest) { $start.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source }
$start.Arguments = '"' + (Join-Path $PSScriptRoot 'main.mjs') + '"'
$start.WorkingDirectory = $vault
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$start.EnvironmentVariables.Clear()
$start.EnvironmentVariables['SystemRoot'] = [Environment]::GetFolderPath('Windows')
$start.EnvironmentVariables['TEMP'] = [IO.Path]::GetTempPath()
try {
    $started = $proxy.Start()
    if (-not $started) { throw 'Node.js indisponible.' }
    $master = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($keyFile), $null, $scope)
    try { $proxy.StandardInput.WriteLine([Convert]::ToBase64String($master)) }
    finally { [Array]::Clear($master, 0, $master.Length) }
    if ($proxy.StandardOutput.ReadLine() -ne '{"ok":true}') {
        throw 'Proxy indisponible. Vérifiez Node.js 26 et le port 8787.'
    }
    $form = New-Object Windows.Forms.Form
    $form.Text = 'Yume · Coffre local'
    $form.StartPosition = 'CenterScreen'
    $form.FormBorderStyle = 'FixedDialog'
    $form.MaximizeBox = $false
    $form.Font = New-Object Drawing.Font('Segoe UI', 10)
    $form.BackColor = [Drawing.Color]::AliceBlue
    $form.ForeColor = [Drawing.Color]::MidnightBlue
    $form.ClientSize = New-Object Drawing.Size(470, 536)
    $title = Add-VaultControl Label 'Autoriser un fil' 22 14 425 35
    $title.Font = New-Object Drawing.Font('Segoe UI Semibold', 16)
    [void](Add-VaultControl Label 'Utilisez un compte Windows distinct de celui des agents.' 24 51 430 26)
    [void](Add-VaultControl Label 'Code du fil Yume · valable 15 min' 24 87 420 23)
    $code = Add-VaultControl TextBox '' 24 112 420 28
    [void](Add-VaultControl Label 'Clé API OpenAI' 24 148 420 22)
    $secret = Add-VaultControl TextBox '' 24 171 420 28
    $secret.UseSystemPasswordChar = $true
    [void](Add-VaultControl Label 'Plafond en centimes USD' 24 216 220 28)
    $budget = Add-VaultControl NumericUpDown '' 251 212 193 30
    $budget.Maximum = 10000
    $budget.Minimum = 43
    $budget.Value = 100
    [void](Add-VaultControl Label 'GPT-4.1 mini · texte · réservation de 0,421 USD par appel' 24 252 423 26)
    $allow = Add-VaultControl Button 'Autoriser ce fil' 24 281 420 39
    $allow.BackColor = [Drawing.Color]::RoyalBlue
    $allow.ForeColor = [Drawing.Color]::White
    $allow.FlatStyle = 'Flat'
    $status = Add-VaultControl Label 'Laissez cette fenêtre ouverte pendant la tâche.' 24 328 425 30
    $list = Add-VaultControl ListBox '' 24 363 420 102
    $list.DisplayMember = 'Label'
    $list.HorizontalScrollbar = $true
    $refresh = Add-VaultControl Button 'Actualiser les soldes' 24 478 205 36
    $revoke = Add-VaultControl Button 'Révoquer la sélection' 239 478 205 36
    $onAllow = {
        try {
            [void](Invoke-VaultCommand @{action='/grant'; code=$code.Text.Trim(); key=$secret.Text.Trim(); cents=[int]$budget.Value})
            $code.Clear()
            Show-VaultGrants
            $status.Text = 'Autorisation créée. Le proxy reste actif.'
        } catch { $status.Text = 'Refus. Vérifiez le code, sa durée et la clé.' }
        finally { $secret.Clear() }
    }
    $allow.Add_Click($onAllow)
    $refresh.Add_Click({
        try { Show-VaultGrants; $status.Text = 'Soldes actualisés.' }
        catch { $status.Text = 'Proxy indisponible.' }
    })
    $onRevoke = {
        if (-not $list.SelectedItem) { return }
        try {
            [void](Invoke-VaultCommand @{action='/revoke'; id=$list.SelectedItem.Id})
            Show-VaultGrants
            $status.Text = 'Autorisation révoquée.'
        } catch { $status.Text = 'Échec de révocation. Fermez le coffre.' }
    }
    $revoke.Add_Click($onRevoke)
    Show-VaultGrants
    if ($SelfTest) {
        $expires = [DateTimeOffset]::UtcNow.AddMinutes(10).ToUnixTimeMilliseconds()
        if ($PreviewPath) {
            $form.ShowInTaskbar = $false
            $form.Opacity = 0
            $form.Show()
            $form.PerformLayout()
            $bitmap = New-Object Drawing.Bitmap($form.Width, $form.Height)
            try {
                $form.DrawToBitmap($bitmap, [Drawing.Rectangle]::new(0, 0, $form.Width, $form.Height))
                $bitmap.Save($PreviewPath, [Drawing.Imaging.ImageFormat]::Png)
            } finally { $bitmap.Dispose(); $form.Hide() }
        }
        $code.Text = "thr_demo.$expires." + ('a' * 43)
        $secret.Text = 'sk-' + ('b' * 32)
        & $onAllow
        if ($list.Items.Count -ne 1 -or $secret.Text) { throw 'Échec de création.' }
        & $onRevoke
        if ($list.Items.Count -ne 0) { throw 'Échec de révocation.' }
        foreach ($name in '', 'master.dpapi', 'grants.sqlite') {
            $item = Join-Path $vault $name
            $rules = (Get-Acl -LiteralPath $item).GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
            $others = @($rules | Where-Object { $_.IdentityReference -ne $identity.User -and $_.IdentityReference -ne $system })
            if (@($rules).Count -eq 0 -or $others.Count -ne 0) { throw "Droits trop larges : $name" }
        }
        if (-not $ownSession -or (Test-OwnSession $system)) { throw 'Session attribuée au mauvais compte.' }
        'DPAPI, droits, session, proxy, autorisation et révocation OK'
    } else {
        [void]$form.ShowDialog()
    }
} finally {
    if ($form) { $form.Dispose() }
    if ($started -and -not $proxy.HasExited) {
        $proxy.StandardInput.Close()
        if (-not $proxy.WaitForExit(2000)) { $proxy.Kill(); $proxy.WaitForExit() }
    }
    $proxy.Dispose()
    if ($SelfTest) {
        foreach ($name in 'master.dpapi','grants.sqlite','grants.sqlite-journal') {
            [IO.File]::Delete((Join-Path $vault $name))
        }
        [IO.Directory]::Delete($vault)
    }
}
