# Evidence — verbatim JSON-RPC transcript

Generated 2026-12-04T19:54:51.547Z by `node bugs/collect-raw-rpc.mjs`.

Endpoint: `https://api.mainnet-beta.solana.com` · Token program: `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`

## Tether impostor — pool 286pz… (Raydium CLMM)

- impostor mint: `7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w`
- pool: `286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF`
- canonical mint: `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` (Tether (USDT))
- token accounts in the pool: **2** · USDC in pool: **0** · quote leg: **14.68188** `Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB` · base leg: **5757208139.780421**

### `getTokenAccountsByOwner` — request

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "getTokenAccountsByOwner",
  "params": [
    "286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF",
    {
      "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
    },
    {
      "encoding": "jsonParsed"
    }
  ]
}
```

### `getTokenAccountsByOwner` — response

```json
{
  "jsonrpc": "2.0",
  "result": {
    "context": {
      "slot": 477498677,
      "apiVersion": "4.3.0-beta.2"
    },
    "value": [
      {
        "pubkey": "6bPGNNbjQNNLtHPm5nmz382oZ77ELhiS5JVBtVWRp4Xc",
        "account": {
          "lamports": 2039280,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
                "owner": "286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "14681880",
                  "decimals": 6,
                  "uiAmount": 14.68188,
                  "uiAmountString": "14.68188"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      },
      {
        "pubkey": "92j4xt5hCynvSaseKzVXWxHKVJdFFWXgZgvF9AEBTR5U",
        "account": {
          "lamports": 2039280,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "7ZBzZ6f1i65RzzQ3iJtQWuDXxh3WNgsmT4rVWxkrtA8w",
                "owner": "286pzEkNXKjipszXtdjPm62qvDw74Dz8wCjPUEHPpwSF",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "5757208139780421",
                  "decimals": 6,
                  "uiAmount": 5757208139.780421,
                  "uiAmountString": "5757208139.780421"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      }
    ]
  },
  "id": 1
}
```

## Aave impostor — pool BXsWs… (Raydium CLMM)

- impostor mint: `83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh`
- pool: `BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp`
- canonical mint: `AavE1kKKnesPw4MuRJmJ9jZs9QzEE8CPxQ3ViczUDfc1` (Aave (AAVE))
- token accounts in the pool: **2** · USDC in pool: **20.252256** · quote leg: **20.252256** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` · base leg: **20997992.12589**

### `getTokenAccountsByOwner` — request

```json
{
  "jsonrpc": "2.0",
  "id": 4,
  "method": "getTokenAccountsByOwner",
  "params": [
    "BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp",
    {
      "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
    },
    {
      "encoding": "jsonParsed"
    }
  ]
}
```

### `getTokenAccountsByOwner` — response

```json
{
  "jsonrpc": "2.0",
  "result": {
    "context": {
      "slot": 477498695,
      "apiVersion": "4.3.0-beta.2"
    },
    "value": [
      {
        "pubkey": "BxFizcGrgUFM2dynMDNmwXAmMN9XoN85xN8zFF9JvfJE",
        "account": {
          "lamports": 1488440,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "83kw8RbTvD3192wYPfb9D3msgV2ABoEnD4hEZrUDyyVh",
                "owner": "BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "20997992125890",
                  "decimals": 6,
                  "uiAmount": 20997992.12589,
                  "uiAmountString": "20997992.12589"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      },
      {
        "pubkey": "EMbp2uRMJQxbk6HHFGSc2sQepy3rx3p4uUSPXjVYKZk8",
        "account": {
          "lamports": 1488440,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                "owner": "BXsWsZe4VUquBNbL3q765Ya8quJyN8Ehqmeb8EJ1ctUp",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "20252256",
                  "decimals": 6,
                  "uiAmount": 20.252256,
                  "uiAmountString": "20.252256"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      }
    ]
  },
  "id": 4
}
```

## PayPal USD impostor — pool 4cTJd… (Raydium CLMM)

- impostor mint: `9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5`
- pool: `4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf`
- canonical mint: `2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo` (PayPal USD (PYUSD))
- token accounts in the pool: **2** · USDC in pool: **1.895549** · quote leg: **1.895549** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` · base leg: **2791666987.299322**

### `getTokenAccountsByOwner` — request

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "getTokenAccountsByOwner",
  "params": [
    "4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf",
    {
      "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
    },
    {
      "encoding": "jsonParsed"
    }
  ]
}
```

### `getTokenAccountsByOwner` — response

```json
{
  "jsonrpc": "2.0",
  "result": {
    "context": {
      "slot": 477498715,
      "apiVersion": "4.3.0-beta.2"
    },
    "value": [
      {
        "pubkey": "WwsZrsskuTdFKJd7FXbgfWXehMTYTbLDLY1FnYDKnaw",
        "account": {
          "lamports": 2039280,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "9SuoKpshLWiuDj1rgnLvMJGtPi1TrD4CYgRQgCpTuxF5",
                "owner": "4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "2791666987299322",
                  "decimals": 6,
                  "uiAmount": 2791666987.299322,
                  "uiAmountString": "2791666987.299322"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      },
      {
        "pubkey": "DYmpTmAAJzbhUs6A7fWfkoAgyfgxhXMFduzri4jVWw5k",
        "account": {
          "lamports": 2039280,
          "data": {
            "program": "spl-token",
            "parsed": {
              "info": {
                "isNative": false,
                "mint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
                "owner": "4cTJdTayuxa81zCAzLCoTRvvVFmcs8Sj1MiFK1KTMDhf",
                "state": "initialized",
                "tokenAmount": {
                  "amount": "1895549",
                  "decimals": 6,
                  "uiAmount": 1.895549,
                  "uiAmountString": "1.895549"
                }
              },
              "type": "account"
            },
            "space": 165
          },
          "owner": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
          "executable": false,
          "rentEpoch": 18446744073709552000,
          "space": 165
        }
      }
    ]
  },
  "id": 7
}
```
