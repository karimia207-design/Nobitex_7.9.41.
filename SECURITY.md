# Security Policy

## API credentials

Never commit Nobitex API credentials, private keys, access tokens, passwords, signing keystores, or keystore passwords to this repository. Use a dedicated READ-only key for the browser and for balance access. Only if you intend to place real manual Android orders, use a separate READ + TRADE key. Never grant withdrawal permissions. Revoke any key exposed in a chat or screenshot before connecting.

## Reporting

Do not publish credentials or exploitable security details in public issues. Rotate any credential that may have been exposed and report the issue privately to the repository owner.

## Scope

The scanner never sends orders. The separate Android ticket can submit real spot limit orders after a native confirmation. Verify market, side, quantity, unit price, and total there. A successful order response is not a fill. If the result is uncertain, reconcile with exchange orders and trades before unlocking. No withdrawals.
