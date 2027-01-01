# FDE Roadmap

## Project: Financial Reconciliation Platform

### Day 1 — Python Fundamentals

- Python version: 3.13.5
- IDE: VS Code
- Concepts practised:
  - Lists and dictionaries
  - Functions
  - Generator expressions
  - Conditional filtering
  - sum() and len()

### Completed exercises

- Calculate total transaction value
- Count transactions
- Count successful transactions
- Calculate successful transaction value

### Learning outcome

Built a Python program to analyse basic financial transaction data.

## Dayline app

Start the local web server and SQLite database:

```powershell
Set-Location C:\Users\Rachana\FDE-Roadmap
node server.js
```

Open:

- Laptop: `http://127.0.0.1:3000`
- iPhone on the same Wi-Fi network: `http://YOUR-LAPTOP-IP:3000`

The app stores tasks in `dayline.sqlite`. Browser localStorage and IndexedDB remain as migration fallbacks.