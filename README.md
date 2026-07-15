[![Discord](https://img.shields.io/badge/Join_Programs-5865F2?logo=discord&logoColor=white&style=for-the-badge)](https://discord.gg/programs)

## Features

- Clone roles with permissions
- Clone channels and categories
- Clone custom emojis (static & animated)
- Clone server settings (name, verification level, etc)
- Real-time progress with live logs

## Installation

1. Install [Node.js](https://nodejs.org/) 18+

2. Install dependencies:
   - `npm install`

3. Create `.env` file:
   - `PORT=3000`

## How to Get Discord Self Token

1. Open Discord in browser (discord.com)
2. Press `F12` → Console
3. Type: `localStorage.getItem("token")`
4. Copy the token (without quotes)

## Usage

`node index.js` to start server

Open `http://localhost:3000` in browser
