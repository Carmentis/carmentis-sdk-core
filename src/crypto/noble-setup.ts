/**
 * Wires hash implementations into the `@noble` curve packages.
 *
 * `@noble/secp256k1` and `@noble/ed25519` ship without synchronous hash functions and expect
 * the host to provide them. Importing this module for its side effect makes their sync APIs
 * usable; every module calling those APIs must import it.
 */
import {sha256, sha512} from "@noble/hashes/sha2.js";
import {hmac} from "@noble/hashes/hmac.js";
import {hashes as secp256k1Hashes} from "@noble/secp256k1";
import {hashes as ed25519Hashes} from "@noble/ed25519";

secp256k1Hashes.sha256 = sha256;
secp256k1Hashes.hmacSha256 = (key, message) => hmac(sha256, key, message);
ed25519Hashes.sha512 = sha512;
