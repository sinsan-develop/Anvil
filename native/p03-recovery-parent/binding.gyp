{
  "targets": [{
    "target_name": "p03_recovery_parent",
    "sources": ["recovery-parent.cc"],
    "defines": ["NAPI_VERSION=8", "WIN32_LEAN_AND_MEAN", "NOMINMAX"],
    "conditions": [["OS != 'win' or target_arch != 'x64'", {"type": "none"}]]
  }]
}
