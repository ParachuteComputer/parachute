# Pair another device, from Parachute itself (T-615)

**What is judged:** Settings → You → Your key now has **Pair another device** beside Back up. Look at the plain words, the
QR code, the code check, and that nothing goes until the codes match and the device unlock passes.

## Run it

```sh
npx vite --port 1477 &
node walkthrough/t615/shoot.mjs http://localhost:1477 <qr.svg> <link>
```

The screens are the web build on a phone-sized page with the shell faked in the page. The QR code in them is one the
real shell drew for a live pairing over wss://pairing.buzz.xyz (`PAIR_QR_OUT=… cargo test --test pair_send -- --ignored`),
which also carried a key end to end to Parachute's own receiving side.

## Steps

1. **Your key.** `walkthrough/t615/01-your-key.png`.
   "Your key in Settings has a new button: Pair another device, next to Back up your key."
2. **Scan this.** `02-scan-this.png`.
   "On the other device you choose Pair from another device, then scan this code or paste the link."
3. **The codes.** `03-codes.png`.
   "Both devices show the same six digits. Only if they match do you send. Then the phone or Mac asks its own unlock."
4. **Sent.** `04-sent.png`.
   "The key is on the other device. This screen never held it: the app's native side sent it, encrypted."
