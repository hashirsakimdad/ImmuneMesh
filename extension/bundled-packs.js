// Prototype trust anchor and signed declarative rule profiles.
// Private key was generated in memory only and is not part of this repository.
export const TRUSTED_KEYS = Object.freeze({
  "prototype-2026-12": "MCowBQYDK2VwAyEAizOGke27L7ddBLqs0ZQVT0mwSFWozP1f/AzwJFZIafs="
});
const packs = {
  "standard": {
    "formatVersion": 1,
    "packId": "standard",
    "version": 1,
    "keyId": "prototype-2026-12",
    "ruleIds": [
      "IM-001",
      "IM-002",
      "IM-003",
      "IM-004",
      "IM-005",
      "IM-006",
      "IM-007",
      "IM-008",
      "IM-009",
      "IM-010"
    ],
    "signature": "LT9vome/NJuNYgE90TBTET8TSdWJAoMNmkPLUfxTz0Ofx/XFWEofM8Jjw7k1u2dGuayJUKKSIw7ztD5FCvy6Cg=="
  },
  "authentication": {
    "formatVersion": 1,
    "packId": "authentication",
    "version": 1,
    "keyId": "prototype-2026-12",
    "ruleIds": [
      "IM-001",
      "IM-002",
      "IM-003",
      "IM-004",
      "IM-008",
      "IM-009",
      "IM-010"
    ],
    "signature": "KlUYcwr+xS9mfHzYVwFGFZjvjRSaRgkJENKHeBQHca13jO5eq4BRYsa/ICqMq4XdnNEnqx2qJ41mJ0JiA5JPDg=="
  },
  "resources": {
    "formatVersion": 1,
    "packId": "resources",
    "version": 1,
    "keyId": "prototype-2026-12",
    "ruleIds": [
      "IM-001",
      "IM-005",
      "IM-006",
      "IM-007",
      "IM-009",
      "IM-010"
    ],
    "signature": "grXj6Tjw3XVzANm5EoXIB1HN1V71sy7ybAU47m5EZbOufYHeAP90d4dn3XNukCahnYQyY8l0JsYal8PPOv+QCw=="
  }
};
for (const pack of Object.values(packs)) {
  Object.freeze(pack.ruleIds);
  Object.freeze(pack);
}
export const BUNDLED_PACKS = Object.freeze(packs);
