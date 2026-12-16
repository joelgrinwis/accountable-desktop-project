# Accountable Desktop

[Accountable](https://github.com/ed-donner/accountable) is a business management system: a sales CRM that grows into the core of an ERP. It's a web app with a React frontend and a Python backend. This repo starts as Accountable as it was at the end of Week 2 Day 4 of my AI SDLC course, with three files written for a desktop version:

- `INTENT.md`: the desktop app to build and its success criteria
- `docs/TECH_STACK.md`: the stack for the desktop app
- `CLAUDE.md`: instructions for the agents

These are my steps for having Claude Code Projects build the desktop app from that intent. In a project, Claude acts as a coordinator. It hands each piece of work to a thread. A thread is a separate Claude Code session that runs in the cloud on its own branch.

## Before you start

- Claude Pro or higher (https://claude.com/pricing). Projects are in beta and aren't on every account yet, or on Team and Enterprise plans. To check, open the Code tab in the Claude desktop app, or https://claude.ai/code, and look for Projects in the sidebar or under More.
- A GitHub account
- Node.js 24 or later

Projects are part of Claude Code. If you use a different coding agent, I suggest watching rather than following along.

## 1. Make your own copy of this repo

On this repo's GitHub page, click **Use this template**, then **Create a new repository**. Choose your own account as the owner and give it any name you like, such as `accountable-desktop`. It can be private or public.

Use the template rather than a fork. With a fork, the agents' pull requests could go to my repo instead of yours.

## 2. Put your name in the intent

On your copy's GitHub page, open `INTENT.md` and click the pencil icon. Replace Ed Donner with your own name, then click **Commit changes**. The app opens signed in as this person.

## 3. Give Claude access to your copy

The threads use the Claude GitHub App to push their branches and open pull requests. If you haven't installed it, install it from https://github.com/apps/claude and choose your new repo. If you installed it for selected repositories only, add your new repo at https://github.com/settings/installations.

## 4. Create the project

Open **Projects** in the sidebar and click **New project**. Name it Accountable Desktop and leave "What do you want to work on?" empty. Under **Context**, click **+**, choose **Add repository** and pick your new repo, then click **Create project**.

When the project opens, the coordinator looks through the repo and may suggest some threads. Leave those and open the project's settings.

In **General**, choose Sonnet 5.5 for the coordinator, and Sonnet 5.5 at medium effort for the threads. If it asks about existing threads, update them to Sonnet 5.5 as well.

In **Environment**, click **+ Add cloud environment**. Name it Accountable Desktop and paste this into the setup script:

```
set -e
/opt/node22/bin/npm install -g n
/opt/node22/bin/n 26
for tool in node npm npx; do ln -sf "/usr/local/bin/$tool" "/opt/node22/bin/$tool"; done
for attempt in 1 2 3; do
  apt-get update && apt-get install -y xvfb xauth fakeroot && break
  sleep 30
done
curl -fsSL https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz | tar -xz -C /usr/local/bin gitleaks
```

It puts Node 26 in place of the cloud's Node 22, since Accountable needs Node 24 or later. It also installs a virtual display for the desktop app's tests, the tools to build a Linux installer, and gitleaks for the secrets check. Ubuntu's download server sometimes times out, so that install is tried up to three times.

Choose the new environment for the project. On the same page, set **Your computer** to Off, so that the threads work only in the cloud and never in the folders on your computer.

Then open **Memory**, paste this into **Project instructions** and click **Save changes**:

```
Carry out everything in INTENT.md.
```

## 5. Wait for the finished app

As soon as you save the instructions, the coordinator starts work. You don't need to send it a message. If nothing starts, send it the same line as a message: `Carry out everything in INTENT.md.`

Each agent works on its own branch, then merges its finished work into `main` through a pull request. You don't review anything along the way. When the independent evaluation passes, the coordinator tells you. `docs/EVALUATION.md` has the results, with screenshots.

The build takes several hours. Now and then a thread stops while other work is waiting for it. If your repo on GitHub gets no new commits or pull requests for about an hour, read the coordinator's latest message. If it doesn't say what the threads are waiting for, send it this: `Please check that every thread is still working, and keep going.`

## 6. Try it on your computer

Clone your copy and build the app. Use your own GitHub name, and your repo's name if it isn't `accountable-desktop`:

```
git clone https://github.com/YOUR-GITHUB-NAME/accountable-desktop.git
cd accountable-desktop
npm install
npm run make
```

"Running the app" below says where the installer is and how to open the app the first time on your system.

## Running the app

Accountable Desktop runs on Mac, Windows and Linux. It needs no server, account or internet connection, and its data is a SQLite file in your system's usual folder for app data. It opens signed in as the person named in `INTENT.md`, with sample data. The menu can start again from the sample data or start empty, after a warning.

### Build and install it

You need Node.js 24 or later. Then, from a fresh clone:

```
npm install
npm run make
```

`npm run make` builds the installer for the system it runs on, so build on the system you want to install on. It finds the result in `out/make/`:

| System  | Installer                                                  | Built on |
| ------- | ---------------------------------------------------------- | -------- |
| Mac     | `out/make/Accountable-0.1.0-<arch>.dmg`                    | a Mac    |
| Windows | `out/make/squirrel.windows/<arch>/AccountableSetup.exe`    | Windows  |
| Linux   | `out/make/deb/x64/accountable_0.1.0_amd64.deb` (and a zip) | Linux    |

The installers aren't signed, so each system warns you the first time. Here is how to open the app anyway.

- **Mac:** open the `.dmg` and drag Accountable into Applications. Open it from Applications. If macOS says it can't verify the app, click Done, open System Settings, then Privacy & Security, scroll down and click **Open Anyway** next to Accountable, then confirm. If it says the app is damaged, run `xattr -cr /Applications/Accountable.app` in Terminal and open it again.
- **Windows:** run `AccountableSetup.exe`. If Windows SmartScreen says it protected your PC, click **More info**, then **Run anyway**. The app installs for your user and opens when it's done.
- **Linux:** install the `.deb` with `sudo apt install ./out/make/deb/x64/accountable_0.1.0_amd64.deb`, then start Accountable from your applications menu or run `accountable`. Without a Debian-based system, unzip the `.zip` and run `accountable` inside it.

### Develop and test

- `npm run desktop` builds and opens the app without an installer.
- `npm run check` runs the formatting, lint, type and secrets checks and every test. `npm run check:quick` leaves out the end-to-end tests.
- `npm run format` fixes the formatting.

`docs/STATUS.md` has more detail.
