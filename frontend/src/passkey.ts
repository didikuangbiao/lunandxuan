import { api } from "./store";

function decode(text: string) {
  return Uint8Array.from(
    atob(text.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
}
function encode(buffer: ArrayBuffer) {
  let value = "";
  for (const b of new Uint8Array(buffer)) value += String.fromCharCode(b);
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function passkey(create: boolean, password = "", label = "") {
  if (!window.PublicKeyCredential || !navigator.credentials)
    throw new Error("请使用支持通行密钥的浏览器，或使用密码登录");
  const { options, id, code } = await api(
    "account/" + (create ? "key-options" : "sign-options"),
    "POST",
    { password },
  );
  options.challenge = decode(options.challenge);
  if (create) options.user.id = decode(options.user.id);
  const key = (await (create
    ? navigator.credentials.create({ publicKey: options })
    : navigator.credentials.get({
        publicKey: options,
      }))) as PublicKeyCredential | null;
  if (!key) throw new Error("验证已取消");
  const res = key.response as AuthenticatorAttestationResponse &
    AuthenticatorAssertionResponse;
  const response = {
    clientDataJSON: encode(res.clientDataJSON),
    ...(create
      ? { attestationObject: encode(res.attestationObject) }
      : {
          authenticatorData: encode(res.authenticatorData),
          signature: encode(res.signature),
          userHandle: res.userHandle ? encode(res.userHandle) : null,
        }),
  };
  await api("account/" + (create ? "add-key" : "sign"), "POST", {
    id,
    code,
    label,
    credential: {
      type: key.type,
      id: key.id,
      rawId: encode(key.rawId),
      response,
    },
  });
}
