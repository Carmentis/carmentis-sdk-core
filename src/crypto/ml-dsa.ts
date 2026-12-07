import {ml_dsa65} from "@noble/post-quantum/ml-dsa.js";
import {randomBytes} from "@noble/post-quantum/utils.js";

export const MLDsa = {
  generateKeyPair,
  sign,
  verify
};

function generateKeyPair(seed: any) {
  if(seed == undefined) {
    seed = randomBytes(32);
  }

  const keys = ml_dsa65.keygen(seed);

  return { publicKey: keys.publicKey, privateKey: keys.secretKey };
}

function sign(privateKey: any, data: any) {
  return ml_dsa65.sign(data, privateKey);
}

function verify(publicKey: any, data: any, signature: any) {
  try {
    return ml_dsa65.verify(signature, data, publicKey);
  } catch {
    // noble rejects malformed signatures and keys by throwing; report them as invalid.
    return false;
  }
}
