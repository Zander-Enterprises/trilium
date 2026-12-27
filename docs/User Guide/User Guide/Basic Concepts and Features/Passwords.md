# Passwords
The Passwords page stores the logins of websites and applications. They are encrypted, they sync with the notes, and they stay locked until the master password is entered.

To open the page, press <span class="tn-icon bx bx-key"></span> _Passwords_ at the bottom of the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a>, or select it in the <a class="reference-link" href="UI%20Elements/Global%20menu.md">Global menu</a>.

## Setting up

The first time, choose a master password of at least 10 characters. It opens the passwords on every device that syncs, and it is separate from the password of Trilium itself.

> [!WARNING]
> The master password is never saved or sent, so nobody can recover it. To start again without it, press _Forgot the master password?_ on the locked page, which deletes all the saved passwords.

## Interaction

*   To save a login, press _Add password_. _Generate_ creates a random password of 20 characters.
*   To find a login, type a part of its name, website or username in the search box.
*   To use a login, select it and press _Copy_ next to the username or the password, or _Open_ next to the website.
*   To change or remove a login, select it and press _Edit_ or _Delete_.

In the desktop application, a copied username or password is cleared from the clipboard after 30 seconds, and clipboard managers on Linux are asked to leave it out of their history. A browser does not allow this, so there the copied text stays on the clipboard.

## Importing from a browser

1.  Export the passwords as a CSV file. In Firefox, open _Passwords_, then the menu, and select the option to export. Chrome, KeePassXC and Bitwarden can export a CSV file too.
2.  Press _Import_ on the Passwords page and choose the file. Logins that are already saved are skipped.
3.  Delete the CSV file. The passwords in it are not encrypted, so anyone can read it.

## Locking

The page locks when _Lock_ is pressed, when its tab is closed, when the application is reloaded, and after 10 minutes without input on the page. Switching to another tab does not lock it.

## Changing the master password

Press _Change master password_ and enter the current one, then the new one. The other devices ask for the new one after they sync.

A backup from before the change still opens with the old master password. If someone else might know the old one, change the saved passwords on their websites as well.

If two devices each set up a master password before their first sync, both sets of passwords are kept. Each master password opens its own set, and the page shows how many passwords the other one holds.

## Changes on two devices

Logins sync one by one, so different logins can be changed on two devices at the same time. If the same login is changed on both before they sync, the later change is kept. A login that is deleted on one device and edited later on another one is kept as well.

If the passwords are deleted to start over, the page closes on the other devices after they sync.

## Limitations

*   Passwords are not filled in on websites, and they cannot be shared with other people.
*   In a browser, the server delivers the code of the page, so the passwords are only as safe as that server. The desktop application does not depend on it.
*   Nothing protects the passwords from malicious software on a device where they are unlocked.

## Under the hood

Each login is encrypted on the device with XChaCha20-Poly1305 and a random key. That key is encrypted with one derived from the master password through Argon2id. The server, the backups and the sync hold only the encrypted form, from which someone can tell how many passwords there are and when each one changed.

The page runs in a sealed frame that scripts and plugins cannot read and that cannot reach the network. The saved passwords are left out of the search, and the AI features cannot read them.