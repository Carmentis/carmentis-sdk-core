import "./noble-setup";
import {sha256} from "@noble/hashes/sha2.js";
import {getPublicKey, sign as sigsign, verify as sigver} from "@noble/secp256k1";

export const Secp256k1 = {
  publicKeyFromPrivateKey,
  sign,
  verify
};

function publicKeyFromPrivateKey(privateKey: any) {
  return getPublicKey(privateKey);
}

// The message is hashed here, so noble must not hash it a second time.
function sign(privateKey: any, data: any) {
  return sigsign(sha256(data), privateKey, {prehash: false});
}

function verify(publicKey: any, data: any, signature: any) {
  try {
    return sigver(signature, sha256(data), publicKey, {prehash: false});
  } catch {
    // noble rejects malformed signatures and keys by throwing; report them as invalid.
    return false;
  }
}
