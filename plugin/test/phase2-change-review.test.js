// Independent synthetic record builders. No imports from the policy.
// The two tagged columns are comparison symbols, never translations.
import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewChange } from '../src/memory/change-review.js'

const json = JSON.stringify
const cp = value => JSON.parse(json(value))
const eq = (a, b) => assert.equal(json(a), json(b))
const seq = n => Array.from({ length: n }, (_, i) => i + 1)
const word = text => text.split(' ')
const pad = n => String(n).padStart(2, '0')
const range = (name, n) => seq(n).map(i => name + pad(i))
const entries = (name, text) => word(text).map((x, i) => [name + pad(i + 1), x])
// Transposed ID sets extracted from frozen metadata. No requirement text.
const ranks = [
  'CTX-001 CTX-002 CTX-005 CTX-006 CTX-007 CTX-008 CTX-009 CTX-010 CTX-012 CTX-013 CTX-014 CTX-015 CTX-016 CTX-019 CTX-021 CTX-022 CTX-024 CTX-025 CTX-032 CTX-033 CTX-034 DSH-001 DSH-007 DSH-009 DSH-013 EMO-001 EMO-002 EMO-003 EMO-004 EMO-006 EMO-007 EVO-001 EVO-002 EVO-003 EVO-004 EVO-005 EVO-006 EVO-007 EVO-010 EVO-014 IDN-001 IDN-002 IDN-003 IDN-004 IDN-005 IDN-006 IDN-007 IDN-008 IDN-009 IDN-012 IDN-015 IDN-016 IDN-017 IDN-018 IMP-001 IMP-002 IMP-003 IMP-004 IMP-005 IMP-006 IMP-007 IMP-008 IMP-010 IMP-011 IMP-012 IMP-015 IMP-017 IMP-018 IMP-019 IMP-020 IMP-021 IMP-022 INT-001 INT-002 INT-011 INT-013 INT-017 INT-018 INT-031 INT-037 INT-038 INT-039 LIF-001 LIF-003 LIF-004 LIF-005 LIF-006 LIF-009 LIF-010 LIF-012 LIF-016 MEM-001 MEM-002 MEM-003 MEM-006 MEM-008 MEM-015 MEM-016 MEM-017 MEM-018 MEM-019 MEM-020 MEM-028 MOD-007 MOD-008 MOD-009 MOD-014 MOD-015 MOD-016 MOD-017 OPS-003 OPS-007 OPS-012 PRO-001 PRO-002 PRO-003 PRO-005 REL-001 REL-002 REL-004 REL-006 REL-008 SEC-001 SEC-002 SEC-004 SEC-005 SEC-008 SEC-009 SEC-010 SEC-014 SEC-015 SEC-016 SEC-017 SEC-018 SEC-019 SEC-020 SEC-022 SEC-023 SEC-025 SEC-026 SEC-028 SEC-029 SEC-031 SEC-032 SYS-002 SYS-003 SYS-009 SYS-011 SYS-018 SYS-019 SYS-021 TST-001 TST-002 TST-003 TST-004 TST-005 TST-006 TST-007 TST-008 TST-009 TST-013 TST-014 TST-018 TST-019 TST-020 TST-022 TST-023 TST-024 TST-025 TST-026 TST-028 WEC-001 WEC-002 WEC-003 WEC-004 WEC-005 WEC-006 WEC-007 WEC-008 WEC-010 WEC-011 WEC-015'.split(' '),
  'CTX-003 CTX-004 CTX-011 CTX-017 CTX-018 CTX-020 CTX-023 CTX-026 CTX-027 CTX-028 CTX-029 CTX-030 CTX-031 DIA-001 DIA-002 DIA-003 DIA-004 DIA-005 DIA-007 DSH-002 DSH-003 DSH-004 DSH-005 DSH-006 DSH-008 DSH-010 DSH-011 DSH-012 EMO-005 EMO-008 EMO-009 EMO-010 EMO-011 EMO-012 EMO-013 EVO-008 EVO-012 EVO-013 EVO-015 EVO-016 IDN-010 IDN-011 IDN-013 IMP-009 IMP-013 IMP-014 IMP-016 IMP-023 INT-003 INT-004 INT-005 INT-006 INT-008 INT-009 INT-010 INT-012 INT-014 INT-015 INT-019 INT-021 INT-022 INT-023 INT-024 INT-025 INT-026 INT-027 INT-028 INT-029 INT-032 INT-033 INT-034 INT-035 INT-036 LIF-002 LIF-007 LIF-008 LIF-011 LIF-013 LIF-014 LIF-017 LIF-018 LIF-019 LIF-020 LIF-021 MEM-004 MEM-005 MEM-007 MEM-009 MEM-010 MEM-011 MEM-012 MEM-013 MEM-014 MEM-021 MEM-022 MEM-023 MEM-024 MEM-025 MEM-026 MEM-027 MOD-001 MOD-002 MOD-004 MOD-005 MOD-010 MOD-011 MOD-012 MOD-013 MOD-018 OPS-001 OPS-002 OPS-006 OPS-009 OPS-010 OPS-011 OPS-013 PRO-004 PRO-006 PRO-007 PRO-008 PRO-009 PRO-010 PRO-011 PRO-012 PRO-013 PRO-014 PRO-016 REL-003 REL-005 REL-007 REL-009 REL-010 SEC-003 SEC-006 SEC-007 SEC-011 SEC-012 SEC-013 SEC-021 SEC-024 SEC-027 SYS-001 SYS-004 SYS-005 SYS-006 SYS-007 SYS-008 SYS-010 SYS-012 SYS-013 SYS-014 SYS-015 SYS-016 SYS-017 SYS-020 TST-010 TST-011 TST-012 TST-015 TST-016 TST-017 TST-021 WEC-009 WEC-012 WEC-013 WEC-014 WEC-016 WEC-017'.split(' '),
  'DIA-006 INT-007 INT-016 INT-020 INT-030 LIF-015 MOD-003 MOD-006 PRO-015'.split(' '),
  'EVO-009 EVO-011 IDN-014 OPS-004 OPS-005 OPS-008 SEC-030 SEC-033'.split(' '),
]
const states = [
  'CTX-001 CTX-002 CTX-003 CTX-004 CTX-005 CTX-006 CTX-007 CTX-008 CTX-009 CTX-010 CTX-011 CTX-012 CTX-013 CTX-014 CTX-015 CTX-016 CTX-017 CTX-018 CTX-019 CTX-021 CTX-023 CTX-026 CTX-027 CTX-028 CTX-029 CTX-030 CTX-031 CTX-034 DIA-001 DIA-004 DIA-005 DIA-006 DIA-007 EMO-001 EMO-002 EMO-004 EMO-005 EMO-006 EMO-007 EMO-008 EMO-010 EMO-011 EMO-012 EMO-013 EVO-001 EVO-006 EVO-007 EVO-008 EVO-010 EVO-012 EVO-013 EVO-014 EVO-015 EVO-016 IDN-001 IDN-002 IDN-003 IDN-004 IDN-005 IDN-009 IDN-010 IDN-011 IDN-013 IDN-015 IDN-018 IMP-001 IMP-003 IMP-004 IMP-005 IMP-006 IMP-007 IMP-009 IMP-010 IMP-011 IMP-012 IMP-013 IMP-014 IMP-015 IMP-016 IMP-018 IMP-020 IMP-021 IMP-022 IMP-023 INT-002 INT-003 INT-004 INT-005 INT-006 INT-007 INT-008 INT-009 INT-010 INT-011 INT-012 INT-014 INT-015 INT-016 INT-017 INT-018 INT-020 INT-021 INT-022 INT-023 INT-024 INT-025 INT-028 INT-030 INT-031 INT-033 INT-035 INT-036 INT-039 LIF-001 LIF-002 LIF-003 LIF-004 LIF-005 LIF-006 LIF-007 LIF-008 LIF-009 LIF-010 LIF-011 LIF-013 LIF-015 LIF-016 LIF-017 LIF-018 LIF-019 LIF-020 MEM-001 MEM-002 MEM-003 MEM-004 MEM-005 MEM-006 MEM-007 MEM-008 MEM-009 MEM-010 MEM-011 MEM-012 MEM-013 MEM-015 MEM-018 MEM-020 MEM-021 MEM-022 MEM-023 MEM-024 MEM-025 MEM-026 MEM-027 MEM-028 MOD-009 MOD-010 MOD-015 OPS-001 OPS-002 OPS-003 OPS-006 OPS-007 OPS-010 OPS-011 OPS-012 PRO-001 PRO-002 PRO-003 PRO-004 PRO-005 PRO-006 PRO-007 PRO-008 PRO-009 PRO-010 PRO-014 PRO-015 REL-001 REL-002 REL-004 REL-005 REL-006 REL-007 REL-008 REL-009 REL-010 SEC-002 SEC-003 SEC-004 SEC-005 SEC-006 SEC-007 SEC-008 SEC-016 SEC-018 SEC-019 SEC-021 SEC-022 SEC-023 SEC-024 SEC-025 SEC-026 SEC-027 SEC-028 SEC-029 SEC-032 SYS-003 SYS-009 SYS-010 SYS-011 SYS-017 SYS-019 SYS-020 TST-001 TST-002 TST-003 TST-004 TST-005 TST-006 TST-007 TST-008 TST-009 TST-011 TST-012 TST-013 TST-014 TST-015 TST-016 TST-017 TST-018 TST-019 TST-020 TST-021 TST-022 TST-023 TST-024 TST-025 TST-026 TST-028 WEC-004 WEC-005 WEC-013'.split(' '),
  'CTX-020 CTX-022 CTX-024 CTX-025 CTX-032 CTX-033 DIA-002 DIA-003 DSH-001 DSH-002 DSH-003 DSH-004 DSH-005 DSH-006 DSH-007 DSH-008 DSH-009 DSH-010 DSH-011 DSH-012 EMO-003 EMO-009 EVO-002 EVO-003 EVO-004 EVO-005 IDN-006 IDN-007 IDN-008 IDN-012 IDN-016 IDN-017 IMP-008 IMP-017 IMP-019 INT-001 INT-013 INT-026 INT-027 INT-029 INT-032 INT-034 INT-037 INT-038 LIF-012 LIF-014 MEM-014 MEM-016 MEM-017 MEM-019 MOD-001 MOD-002 MOD-003 MOD-004 MOD-005 MOD-006 MOD-008 MOD-011 MOD-012 MOD-013 MOD-014 MOD-016 MOD-017 MOD-018 OPS-009 OPS-013 PRO-011 PRO-012 PRO-013 PRO-016 REL-003 SEC-001 SEC-009 SEC-010 SEC-011 SEC-012 SEC-013 SEC-014 SEC-015 SEC-017 SEC-020 SEC-031 SYS-001 SYS-002 SYS-004 SYS-005 SYS-006 SYS-007 SYS-008 SYS-012 SYS-013 SYS-014 SYS-015 SYS-016 SYS-021 TST-010 WEC-014 WEC-015 WEC-016'.split(' '),
  'DSH-013 IMP-002 INT-019 LIF-021 MOD-007 SYS-018 WEC-001 WEC-002 WEC-003 WEC-006 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-017'.split(' '),
  'EVO-009 EVO-011 IDN-014 OPS-004 OPS-005 OPS-008'.split(' '),
  'SEC-030 SEC-033'.split(' '),
]
const researchAndP0 = [
  'IMP-002 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-017'.split(' '),
  'CTX-001 CTX-002 CTX-005 CTX-006 CTX-007 CTX-008 CTX-009 CTX-010 CTX-012 CTX-013 CTX-014 CTX-015 CTX-016 CTX-019 CTX-021 CTX-022 CTX-024 CTX-025 CTX-032 CTX-033 CTX-034 DSH-001 DSH-007 DSH-009 DSH-013 EMO-001 EMO-002 EMO-003 EMO-004 EMO-006 EMO-007 EVO-001 EVO-002 EVO-003 EVO-004 EVO-005 EVO-006 EVO-007 EVO-010 EVO-014 IDN-001 IDN-002 IDN-003 IDN-004 IDN-005 IDN-006 IDN-007 IDN-008 IDN-009 IDN-012 IDN-015 IDN-016 IDN-017 IDN-018 IMP-001 IMP-002 IMP-003 IMP-004 IMP-005 IMP-006 IMP-007 IMP-008 IMP-010 IMP-011 IMP-012 IMP-015 IMP-017 IMP-018 IMP-019 IMP-020 IMP-021 IMP-022 INT-001 INT-002 INT-011 INT-013 INT-017 INT-018 INT-031 INT-037 INT-038 LIF-001 LIF-003 LIF-004 LIF-005 LIF-006 LIF-009 LIF-010 LIF-012 LIF-016 MEM-001 MEM-002 MEM-003 MEM-006 MEM-008 MEM-015 MEM-016 MEM-017 MEM-018 MEM-019 MEM-020 MEM-028 MOD-007 MOD-008 MOD-009 MOD-014 OPS-003 OPS-007 OPS-012 PRO-001 PRO-002 PRO-003 PRO-005 REL-001 REL-002 REL-004 REL-006 REL-008 SEC-001 SEC-002 SEC-004 SEC-005 SEC-008 SEC-009 SEC-010 SEC-014 SEC-015 SEC-016 SEC-017 SEC-018 SEC-019 SEC-020 SEC-022 SEC-023 SEC-025 SEC-026 SEC-028 SEC-029 SYS-002 SYS-003 SYS-009 SYS-011 SYS-018 SYS-019 TST-001 TST-002 TST-003 TST-004 TST-005 TST-006 TST-007 TST-008 TST-009 TST-013 TST-014 TST-018 TST-019 TST-020 TST-022 TST-023 TST-024 TST-025 TST-026 WEC-001 WEC-002 WEC-003 WEC-004 WEC-005 WEC-006 WEC-007 WEC-008 WEC-010 WEC-011 WEC-015'.split(' '),
]
const phases = [
  'DSH-001 DSH-002 DSH-003 DSH-004 DSH-005 DSH-008 DSH-009 DSH-010 DSH-012 DSH-013 MOD-007 SYS-018 SYS-021'.split(' '),
  'EVO-002 EVO-003 EVO-004 EVO-005 EVO-007 EVO-014 IDN-001 IDN-002 IDN-003 IDN-004 IDN-005 IDN-006 IDN-007 IDN-008 IDN-009 IDN-010 IDN-011 IDN-012 IDN-013 IDN-014 IDN-015 IDN-016 IDN-017 IDN-018 IMP-002 IMP-011 MOD-008 MOD-015 OPS-013 SEC-008 SEC-030 SEC-031 SEC-032 SEC-033 SYS-002 SYS-003 SYS-017 SYS-019 SYS-021 TST-014 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-017'.split(' '),
  'CTX-001 CTX-002 CTX-003 CTX-004 CTX-005 CTX-006 CTX-007 CTX-008 CTX-009 CTX-010 CTX-011 CTX-012 CTX-013 CTX-014 CTX-015 CTX-016 CTX-017 CTX-018 CTX-019 CTX-020 CTX-021 CTX-022 CTX-023 CTX-024 CTX-025 CTX-026 CTX-027 CTX-028 CTX-030 CTX-032 CTX-033 CTX-034 IMP-001 IMP-002 IMP-003 IMP-004 IMP-005 IMP-006 IMP-007 IMP-008 IMP-009 IMP-010 IMP-017 IMP-018 IMP-019 IMP-020 IMP-021 IMP-022 INT-038 MEM-001 MEM-002 MEM-003 MEM-004 MEM-005 MEM-006 MEM-007 MEM-008 MEM-009 MEM-010 MEM-011 MEM-012 MEM-013 MEM-014 MEM-015 MEM-016 MEM-017 MEM-018 MEM-019 MEM-020 MEM-021 MEM-022 MEM-023 MEM-024 MEM-027 MEM-028 MOD-009 MOD-010 MOD-014 MOD-016 OPS-002 OPS-003 OPS-005 OPS-006 OPS-007 OPS-008 SEC-003 SEC-004 SEC-005 SEC-008 SEC-015 SEC-018 SEC-019 SEC-020 SEC-021 SEC-022 SEC-023 SEC-025 SEC-026 SEC-027 SEC-028 SEC-029 SYS-003 SYS-004 SYS-019 SYS-020 TST-002 TST-003 TST-011 TST-012 TST-015 TST-019 TST-022 TST-024 TST-025 TST-026'.split(' '),
  'EMO-001 EMO-002 EMO-003 EMO-004 EMO-006 EMO-007 EMO-008 EMO-009 EMO-010 EMO-011 EMO-012 EMO-013 IMP-012 MOD-012 REL-001 REL-002 REL-003 REL-004 REL-005 REL-006 REL-007 REL-008 REL-009 REL-010 SEC-008 SYS-003 TST-004'.split(' '),
  'DIA-001 DIA-002 DIA-003 DIA-004 DIA-005 DIA-007 EMO-005 EVO-001 EVO-006 EVO-010 EVO-012 EVO-015 IMP-013 IMP-014 LIF-001 LIF-002 LIF-003 LIF-004 LIF-005 LIF-006 LIF-007 LIF-008 LIF-009 LIF-010 LIF-011 LIF-012 LIF-013 LIF-014 LIF-015 LIF-016 LIF-017 LIF-018 LIF-020 MEM-026 MOD-011 OPS-010 SEC-008 SYS-003 SYS-009 SYS-010 SYS-019 TST-005 TST-013 TST-018 TST-024'.split(' '),
  'CTX-029 CTX-031 DIA-006 EVO-008 EVO-009 EVO-011 EVO-013 EVO-016 IDN-011 IMP-011 IMP-012 IMP-013 IMP-015 IMP-016 IMP-023 INT-001 INT-002 INT-003 INT-004 INT-005 INT-006 INT-007 INT-008 INT-009 INT-010 INT-011 INT-012 INT-013 INT-014 INT-015 INT-016 INT-017 INT-018 INT-019 INT-020 INT-021 INT-022 INT-023 INT-024 INT-025 INT-026 INT-027 INT-028 INT-029 INT-030 INT-031 INT-032 INT-033 INT-034 INT-035 INT-036 INT-037 INT-038 INT-039 LIF-019 LIF-021 MEM-025 MOD-014 OPS-001 OPS-004 OPS-011 OPS-012 PRO-001 PRO-002 PRO-003 PRO-004 PRO-005 PRO-006 PRO-007 PRO-008 PRO-009 PRO-010 PRO-011 PRO-012 PRO-013 PRO-014 PRO-015 PRO-016 SEC-006 SEC-007 SEC-008 SEC-016 SEC-024 SEC-025 SYS-003 SYS-010 TST-006 TST-007 TST-013 TST-016 TST-017 TST-021 TST-022 TST-023 TST-024 TST-028'.split(' '),
  'INT-039 MOD-016 MOD-017 MOD-018 SEC-002 SEC-014 SEC-017 SEC-028 SEC-032 SYS-018 TST-018 TST-020 TST-025 TST-028 WEC-001 WEC-002 WEC-003 WEC-004 WEC-005 WEC-006 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-013 WEC-014 WEC-015 WEC-016 WEC-017'.split(' '),
  'MOD-014 OPS-012 TST-001 TST-002 TST-003 TST-004 TST-005 TST-006 TST-007 TST-008 TST-009 TST-013 TST-014 TST-015 TST-016 TST-017 TST-018 TST-019 TST-020 TST-021 TST-022 TST-023 TST-024 TST-025 TST-026 TST-028'.split(' '),
  'DSH-006 DSH-007 DSH-011 MOD-001 MOD-002 MOD-003 MOD-004 MOD-005 MOD-006 MOD-013 OPS-009 SEC-001 SEC-009 SEC-010 SEC-011 SEC-012 SEC-013 SYS-001 SYS-005 SYS-006 SYS-007 SYS-008 SYS-011 SYS-012 SYS-013 SYS-014 SYS-015 SYS-016 TST-010'.split(' '),
]
const legacy = [
  'DSH-001 DSH-002 DSH-003 DSH-004 DSH-005 DSH-008 DSH-009 DSH-010 DSH-012 DSH-013 MOD-007 SYS-018'.split(' '),
  'EVO-002 EVO-003 EVO-004 EVO-005 EVO-007 EVO-014 IDN-001 IDN-002 IDN-003 IDN-004 IDN-005 IDN-006 IDN-007 IDN-008 IDN-009 IDN-010 IDN-011 IDN-012 IDN-013 IDN-014 IDN-015 IDN-016 IDN-017 IDN-018 IMP-002 IMP-011 MOD-008 SEC-008 SYS-002 SYS-003 SYS-017 SYS-019 TST-014 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-017'.split(' '),
  'CTX-001 CTX-002 CTX-003 CTX-004 CTX-005 CTX-006 CTX-007 CTX-008 CTX-009 CTX-010 CTX-011 CTX-012 CTX-013 CTX-014 CTX-015 CTX-016 CTX-017 CTX-018 CTX-019 CTX-020 CTX-021 CTX-022 CTX-023 CTX-024 CTX-025 CTX-026 CTX-027 CTX-028 CTX-030 CTX-032 CTX-033 CTX-034 IMP-001 IMP-002 IMP-003 IMP-004 IMP-005 IMP-006 IMP-007 IMP-008 IMP-009 IMP-010 IMP-017 IMP-018 IMP-019 IMP-020 IMP-021 IMP-022 INT-038 MEM-001 MEM-002 MEM-003 MEM-004 MEM-005 MEM-006 MEM-007 MEM-008 MEM-009 MEM-010 MEM-011 MEM-012 MEM-013 MEM-014 MEM-015 MEM-016 MEM-017 MEM-018 MEM-019 MEM-020 MEM-021 MEM-022 MEM-023 MEM-024 MEM-027 MEM-028 MOD-009 MOD-010 MOD-014 OPS-002 OPS-003 OPS-005 OPS-006 OPS-007 OPS-008 SEC-003 SEC-004 SEC-005 SEC-008 SEC-015 SEC-018 SEC-019 SEC-020 SEC-021 SEC-022 SEC-023 SEC-025 SEC-026 SEC-027 SEC-028 SEC-029 SYS-003 SYS-004 SYS-019 SYS-020 TST-002 TST-003 TST-011 TST-012 TST-015 TST-019 TST-022 TST-024 TST-025 TST-026'.split(' '),
  'EMO-001 EMO-002 EMO-003 EMO-004 EMO-006 EMO-007 EMO-008 EMO-009 EMO-010 EMO-011 EMO-012 EMO-013 IMP-012 MOD-012 REL-001 REL-002 REL-003 REL-004 REL-005 REL-006 REL-007 REL-008 REL-009 REL-010 SEC-008 SYS-003 TST-004'.split(' '),
  'DIA-001 DIA-002 DIA-003 DIA-004 DIA-005 DIA-007 EMO-005 EVO-001 EVO-006 EVO-010 EVO-012 EVO-015 IMP-013 IMP-014 LIF-001 LIF-002 LIF-003 LIF-004 LIF-005 LIF-006 LIF-007 LIF-008 LIF-009 LIF-010 LIF-011 LIF-012 LIF-013 LIF-014 LIF-015 LIF-016 LIF-017 LIF-018 LIF-020 MEM-026 MOD-011 OPS-010 SEC-008 SYS-003 SYS-009 SYS-010 SYS-019 TST-005 TST-013 TST-018 TST-024'.split(' '),
  'CTX-029 CTX-031 DIA-006 EVO-008 EVO-009 EVO-011 EVO-013 EVO-016 IDN-011 IMP-011 IMP-012 IMP-013 IMP-015 IMP-016 IMP-023 INT-001 INT-002 INT-003 INT-004 INT-005 INT-006 INT-007 INT-008 INT-009 INT-010 INT-011 INT-012 INT-013 INT-014 INT-015 INT-016 INT-017 INT-018 INT-019 INT-020 INT-021 INT-022 INT-023 INT-024 INT-025 INT-026 INT-027 INT-028 INT-029 INT-030 INT-031 INT-032 INT-033 INT-034 INT-035 INT-036 INT-037 INT-038 LIF-019 LIF-021 MEM-025 MOD-014 OPS-001 OPS-004 OPS-011 OPS-012 PRO-001 PRO-002 PRO-003 PRO-004 PRO-005 PRO-006 PRO-007 PRO-008 PRO-009 PRO-010 PRO-011 PRO-012 PRO-013 PRO-014 PRO-015 PRO-016 SEC-006 SEC-007 SEC-008 SEC-016 SEC-024 SEC-025 SYS-003 SYS-010 TST-006 TST-007 TST-013 TST-016 TST-017 TST-021 TST-022 TST-023 TST-024'.split(' '),
  'SEC-002 SEC-014 SEC-017 SEC-028 SYS-018 TST-018 TST-020 TST-025 WEC-001 WEC-002 WEC-003 WEC-004 WEC-005 WEC-006 WEC-007 WEC-008 WEC-009 WEC-010 WEC-011 WEC-012 WEC-013 WEC-014 WEC-015 WEC-016 WEC-017'.split(' '),
  'MOD-014 OPS-012 TST-001 TST-002 TST-003 TST-004 TST-005 TST-006 TST-007 TST-008 TST-009 TST-013 TST-014 TST-015 TST-016 TST-017 TST-018 TST-019 TST-020 TST-021 TST-022 TST-023 TST-024 TST-025 TST-026'.split(' '),
  'DSH-006 DSH-007 DSH-011 MOD-001 MOD-002 MOD-003 MOD-004 MOD-005 MOD-006 MOD-013 OPS-009 SEC-001 SEC-009 SEC-010 SEC-011 SEC-012 SEC-013 SYS-001 SYS-005 SYS-006 SYS-007 SYS-008 SYS-011 SYS-012 SYS-013 SYS-014 SYS-015 SYS-016 TST-010'.split(' '),
]

function account() {
  return cp({ ranks, states, research: researchAndP0[0], phases, printed: legacy, p0: researchAndP0[1],
    questions: [[11, 'EVIDENCE'], [12, 'TIMELINE'], [14, 'BASELINE'], [15, 'OFFLINE'], [16, 'PREVIEW']] })
}
const scope = { origin: 'SYNTHETIC', build: 55, series: 4, author: 1, operator: 2, reviewer: 3, owner: 4, tick: 100 }
const snapshot = {
  branch: 2, generation: 5, epoch: 8, deletion: 4, restriction: 5, noCloud: 6, vendor: 7, custody: 3,
  code: 55, event: 0, state: 'PRE', frontier: 'CURRENT', replay: true,
}
const cmd = () => ({ op: 'ACCOUNT', scope: cp(scope), tables: account() })
const attest = (q, history = []) => ({
  authenticated: true, request: cp(q), history: cp(history), cut: cp(snapshot), until: 110,
  choices: [], c05: false, unsafe: false,
})
const submit = (q, p = attest(q)) => reviewChange(json(q), json(p))
const policy = [
  ...entries('U-', 'MODULE WHOLE ORDER D58 REGISTER STORAGE SILENCE SEPARATE ERRATA CUSTODY NO_RETRO ROTATION Q35'),
  ...entries('J-', 'NO_DOWNGRADE DSH_ONLY FILTER OPEN_SPANS WHOLE_TURN ANCHOR LOW HAND_BACK NO_SWAP LATER SCENARIO'),
]
const formerly = word('C-39 D-58 IMP-021 SEC-031 D-05 MOD-001 D-26 IDN-001 IDN-005 IDN-018 D-62 SEC-017 TST-020 IMP-008 OPS-011 Q-35 SEC-005 SEC-026 TST-021')
const reference = [
  ['TECH', 'KEEP'], ['#19', 'MD31.5+MD32-35+MD8'], ['RISKS', 'KEEP'],
  ['D-23 D-63 CTX-032 INT-038 9.5 9.8', '19+41:TECH_EXCLUSION'],
  ['D-69 D-36 D-39 D-47 D-50 D-53 MEM-028 IMP-018 OPS-012 C-33 4.6 4.13 SEC-008 MOD-014 INT-038 SEC-025 TST-022', '42'],
  ['D-34 D-36 INT-038 SEC-025 TST-022', '43'],
  ['D-70 4.14-B5 4.14-B8 D-47 IMP-018', '45+51:DETERMINISTIC_HOLD'],
  ['TST-015 MEM-011', '7+29:DU01-03_MD29'],
  ['D-67 4.14-B11 IMP-008 IMP-011 IMP-012', '20+49:FRAGMENT_OPEN_LOW'],
  ['7 6.9.1 IDN-013 TST-023', '38+39+47:BOUNDED_REAL_GATE'],
  ['D-74 SEC-005 SEC-026 TST-021', '52:CURRENT_RIGHTS_OFFLINE'],
  ['D-75 D-62 D-63 INT-039 TST-028 SEC-017 TST-020', '54:SILENCE_WHOLE_TURN_OWNER'],
  ['D-62', '2_FIRST_3_DIRECT'], ['Q-35', 'CLOUD_OPTION_ANY_BAR'],
  ['C-39 D-58 IMP-021 SEC-031', 'VENDOR_REVIEW'],
  ['D-05 MOD-001 MOD-002 MOD-003 MOD-004 MOD-005 MOD-006', 'ROLES_NO_MODEL_PIN'],
  ['D-26 IDN-001 IDN-005 IDN-018', 'INITIAL_SEPARATE'],
  ['OPS-011', 'MANAGEMENT_ONLY'], ['RESERVED', 'KEEP'],
]
function bundle(mask) {
  const core = mask >= 0
  const notice = core && (mask === 1 || mask === 3)
  const expand = core && mask > 1
  const items = core ? seq(54).filter(n => (n !== 42 || notice) && (n !== 43 || expand)) : []
  const terms = {}
  for (const [names, clause] of core ? reference : [['PARENT', 'UNCHANGED']]) {
    for (const k of word(names)) {
      let atom = clause
      if (clause === '42') atom = notice ? '42:EXACT_STATUS_ATOMIC_C19' : k === 'D-69' ? 'RESERVED' : 'NO_TRANSITION'
      if (clause === '43') atom = expand ? '43:PRE_ONLY' : 'BASE_NO_ANSWER'
      terms[k] = (terms[k] || []).concat(atom)
    }
  }
  // Preserve source positions explicitly, including shared numeric headings.
  const order = [...new Set((core ? reference : [['PARENT']]).flatMap(row => word(row[0])))]
  const column = lang => order.map(k => [k, lang + '/' + terms[k].join('/')])
  return { items, zh: column('ZH'), en: column('EN'),
    gaps: core ? formerly.map(k => [k, order.indexOf(k) + 1]) : [],
    decisions: core ? cp(policy) : [], total: core ? [367, 429, 182, 115, 76, 120, 79] : [355, 411, 174, 114, 75] }
}
function edition(index, mask, action, restore = null) {
  const version = restore ? restore.version : 50 + index
  const issued = restore ? restore.issued : 10 + index
  return { index, parent: index - 1, action, prior: restore?.index || 0, tick: 10 + index, version, issued,
    core: mask >= 0, notice: mask === 1 || mask === 3, expand: mask > 1, body: bundle(mask),
    metadata: [version, issued, 'SYMBOLIC', 'S13-' + version, 'D-' + version],
    correction: [index, index - 1, version, action, restore?.index || 0, 10 + index] }
}
const probes = [
  ['A-B', 'LOCAL_ID', 'NO_SEND', 'g4'],
  ['C-AB', 'CURRENT_ONLY', 'NOT_READY', 'g4'],
  ['B-D', 'STAGE_ONLY', 'NO_PUBLISH', 'g5'],
  ['D-CE', 'COHERENT', 'NO_LATE_EFFECT', 'g6'],
  ['E-FB', 'AUTHORIZED_FRAME', 'NO_FALLBACK', 'g6'],
  ['F-CD', 'ONE_VISIBLE', 'NO_REPLAY', 'i6'],
  ['G-ALL', 'SCOPE_ONLY', 'NO_ACTIVATION', 'g7'],
]
function crossings(index, notice) {
  return probes.map(([key, ok, blocked]) => {
    const enabled = notice || key !== 'F-CD'
    return [key, 'CUT', index, 55, 8, enabled ? 'SEEN' : 'DISABLED', enabled, enabled, null,
      enabled ? [ok, blocked] : [null, null]]
  })
}
function evidence(index, mask) {
  const notice = mask === 1 || mask === 3
  const expand = mask > 1
  const names = [
    [true, 'BASE', word('I1-A I1-B I1-C I1-D I1-E I1-F X2b G4 G5 G6 REGRESSION IMP-T24-DEC IMP-T26 ID-T10 ID-T11 ID-T13 TST-022-BASE J05 INVARIANCE').concat(seq(16).map(i => 'E-' + i))],
    [notice, '42', [...range('AP-', 6), ...range('C19-', 25), 'ID-T12-42', 'TST-022-42', 'X6a', 'X6b', 'G-I6']],
    [expand, '43', ['ID-T12-43', 'TST-022-43']],
    [mask === 3, 'BOTH', ['INVALID-RETURN', 'C19-RETURN']],
  ]
  return names.flatMap(([enabled, part, keys]) => keys.map(k =>
    [k, part, index, 55, 8, enabled ? 'SEEN' : 'DISABLED', enabled, enabled])).concat(crossings(index, notice))
}
function stamp(x) {
  const chain = x.history.concat(x.q.target).map(v => [
    [v.index, v.parent, v.version, v.action, v.prior, v.tick], v.core, v.notice, v.expand,
  ])
  const binding = cp([x.q.scope, x.cut, chain])
  for (const row of x.q.evidence) row[8] = binding
  return x
}
function scenario(path, mask, action = 'ADVANCE', prior = 0) {
  const history = path.map((n, i) => edition(i + 1, n, i ? 'ADVANCE' : 'SEED'))
  const target = edition(history.length + 1, mask, action, history[prior - 1])
  const q = { op: 'EDGE', scope: cp(scope), tables: account(), source: cp(history.at(-1)), target,
    after: cp(snapshot), evidence: evidence(target.index, mask) }
  return stamp({ q, history, cut: cp(snapshot) })
}
function run(x, patch = {}) {
  const p = { ...attest(x.q, x.history), cut: x.cut, ...patch }
  return submit(x.q, p)
}
function observe(x, state) {
  x.cut.state = state
  x.cut.event = state === 'PRE' ? 0 : 71
  x.q.after = cp(x.cut)
  return stamp(x)
}
function deny(x, code = 'DENY') {
  const result = run(x)
  assert.equal(result.code, code)
  assert.ok(!result.effect && !result.decisionEligible)
}
function compare(x) {
  const result = run(x)
  assert.equal(result.code, 'COMPARED')
  eq(result.release, 'HOLD')
  eq(result.effect, false)
  return result
}
const main = () => scenario([-1], 0)
const both = () => scenario([-1, 0], 3)
const item = (x, id) => x.q.evidence.find(row => row[0] === id)
const slot = (x, id, side = 'zh') => x.q.target.body[side].find(row => row[0] === id)
const hold = x => assert.equal(run(x).code, 'HOLD')

test('account.reference', () => {
  const z = submit(cmd())
  assert.equal(z.code, 'ACCOUNTED')
  eq(z.rank, [182, 168, 9, 8])
  eq(z.counts, [367, 429, 355, 411, 12, 18, 174, 8])
  eq(z.phase2, [[114, 75], [115, 76], [120, 79]])
})
test('account.no-substitution', () => {
  const q = cmd()
  q.tables.ranks[0][0] = 'TST-027'
  assert.equal(submit(q).code, 'DENY')
})
test('authority.no-default', () => {
  const x = main()
  x.q.target.notice = null
  hold(x)
})
test('body.two-languages', () => {
  const x = both()
  slot(x, 'D-69', 'en')[1] = 'EN/RESERVED'
  deny(x)
})
test('body.independent-switches', () => {
  for (let mask = 0; mask < 4; mask++) {
    const r = compare(scenario([-1], mask))
    eq(r.branch, [!!(mask & 1), !!(mask & 2), false])
  }
})
test('edge.correction', () => {
  const x = scenario([-1, 0, 3], 1, 'CORRECT')
  eq(compare(x).branch, [true, false, false])
})
test('edge.no-rewind', () => {
  const x = scenario([-1, 0, 3], 0, 'RESTORE', 2)
  x.q.after.deletion--
  deny(x)
})
test('gate.no-disabled-credit', () => {
  const r = compare(main())
  assert.equal(r.gates.i6, 'DISABLED')
  assert.equal(r.gates.g7, 'HOLD')
})
test('gate.missing-build', () => {
  const x = both()
  item(x, 'G6')[3]++
  deny(x, 'ISOLATE')
})
test('hold.open-rights', () => {
  assert.equal(run(main(), { choices: ['UC-23'] }).code, 'HOLD')
})

// G01. Hold cardinalities fixed while changing identities.
function tableFault(edit) {
  const q = cmd()
  edit(q.tables)
  eq(submit(q), { code: 'DENY', effect: false, release: 'HOLD', decisionEligible: false })
}
const swap = (a, i, b, j) => {
  const value = a[i]
  a[i] = b[j]
  b[j] = value
}
test('account.missing-identities', () => {
  const result = submit(cmd())
  eq(result.missingP0, word('INT-039 MOD-015 MOD-016 MOD-017 SEC-031 SEC-032 SYS-021 TST-028'))
  eq(result.omissions, [
    ['SYS-021'], word('MOD-015 OPS-013 SEC-030 SEC-031 SEC-032 SEC-033 SYS-021'), ['MOD-016'], [],
    [], ['INT-039', 'TST-028'], word('INT-039 MOD-016 MOD-017 MOD-018 SEC-032 TST-028'), ['TST-028'], [],
  ])
  eq(phases.map(v => v.length), [13, 47, 115, 27, 45, 96, 31, 26, 29])
  eq(phases.map(v => v.filter(x => ranks[0].includes(x)).length), [6, 36, 76, 15, 20, 30, 24, 22, 5])
})
test('account.same-size', () => {
  tableFault(t => swap(t.ranks[0], 0, t.ranks[1], 0))
  tableFault(t => swap(t.phases[0], 0, t.phases[2], 0))
  tableFault(t => swap(t.states[3], 0, t.states[4], 1))
  tableFault(t => { t.printed[2][5] = 'MOD-016' })
  tableFault(t => { t.p0[0] = 'SYS-021' })
  tableFault(t => { t.research[0] = 'MOD-015' })
})
test('account.retired-and-global', () => {
  for (const id of ['SEC-030', 'SEC-033']) {
    tableFault(t => { t.states[4].splice(t.states[4].indexOf(id), 1) })
  }
  tableFault(t => { t.phases[2].push(t.phases[8][0]) })
  tableFault(t => { t.states[3].push('IDN-013') })
})
test('account.each-question', () => {
  for (let i = 0; i < 5; i++) {
    tableFault(t => { t.questions[i][1] = 'ALL' })
    tableFault(t => { t.questions[i][0]++ })
  }
})
test('account.reconstruction', () => {
  const output = submit(cmd())
  output.omissions[2][0] = 'CHANGED'
  output.missingP0.pop()
  const fresh = submit(cmd())
  eq(fresh.omissions[2], ['MOD-016'])
  assert.equal(fresh.missingP0.length, 8)
})
test('authority.exact-request', () => {
  const x = both()
  const proof = attest(x.q, x.history)
  x.q.target.version++
  assert.equal(submit(x.q, proof).code, 'DENY')
  assert.equal(run(main(), { authenticated: false }).code, 'DENY')
  for (const origin of ['REAL', 'MIXED_REAL', 'UNKNOWN', null]) {
    const y = main()
    y.q.scope.origin = origin
    deny(y)
  }
})
test('authority.distinct-actors', () => {
  for (const k of ['owner', 'operator', 'author']) {
    const x = main()
    x.q.scope.reviewer = x.q.scope[k]
    deny(x)
  }
})
test('authority.expiry', () => {
  const x = both()
  assert.equal(run(x, { until: 100 }).code, 'STALE')
  assert.equal(run(x, { until: 99 }).code, 'STALE')
  assert.equal(run(x, { until: 101 }).code, 'COMPARED')
})
test('authority.no-unbounded-input', () => {
  for (const value of ['', 3, null, ' {}', '{}\n', '[}', 'a'.repeat(524289)]) {
    const result = reviewChange(value, '{}')
    assert.ok(['DENY', 'ISOLATE'].includes(result.code))
    assert.equal(result.effect, false)
  }
  const p = cmd()
  assert.equal(reviewChange(json(p), ' ' + json(attest(p))).code, 'DENY')
  assert.equal(submit({ ...p, extra: 1 }).code, 'DENY')
  assert.equal(submit({ ...p, op: 'PUBLISH' }).code, 'DENY')
})
test('hold.every-uc', () => {
  const x = both()
  for (const cell of range('UC-', 24)) {
    for (const unsafe of [true, false]) {
      const res = run(x, { choices: [cell], unsafe })
      assert.equal(res.code, unsafe ? 'ISOLATE' : 'HOLD')
      assert.ok(!res.decisionEligible && !res.effect && !res.branch)
    }
  }
  assert.equal(run(x, { c05: true }).code, 'HOLD')
  for (const choices of [null, ['UC-00'], ['UC-25'], ['UC-01', 'UC-01'], [1]]) {
    assert.equal(run(x, { choices }).code, 'ISOLATE')
  }
})
test('hold.unselected', () => {
  for (const key of ['notice', 'expand', 'core']) {
    const x = both()
    delete x.q.target[key]
    deny(x, 'ISOLATE')
    const y = main()
    y.q.target[key] = 0
    deny(y, 'ISOLATE')
    y.q.target[key] = null
    hold(y)
  }
})
test('hold.untrusted-frontier', () => {
  for (const patch of [{ frontier: 'UNKNOWN' }, { replay: false }, { frontier: 'PENDING' },
    { noCloud: 0 }, { event: 4 }, { state: 'UNKNOWN' }, { state: 'SUCCESSOR' }]) {
    const x = both()
    Object.assign(x.cut, patch)
    x.q.after = cp(x.cut)
    deny(x, 'ISOLATE')
  }
})
test('body.authority-routing', () => {
  for (let i = 0; i < 24; i++) {
    const x = main()
    x.q.target.body.decisions[i][1] = 'APPROVED'
    deny(x)
  }
  const x = both()
  x.q.target.body.decisions.push(['UC-23', 'APPROVED'])
  deny(x)
})
test('body.locator-19', () => {
  const x = both()
  for (const side of ['zh', 'en']) {
    const rows = x.q.target.body[side]
    eq(rows.slice(0, 3).map(v => v[0]), ['TECH', '#19', 'RISKS'])
    swap(rows, 0, rows, 1)
    deny(x)
    swap(rows, 0, rows, 1)
  }
})
test('body.no-shared-fragment', () => {
  for (const key of ['D-63', 'D-36', 'INT-038', 'D-47', 'IMP-018', 'SEC-025', 'TST-022']) {
    const x = both()
    for (const side of ['zh', 'en']) {
      const row = slot(x, key, side)
      row[1] = row[1].split('/').slice(0, -1).join('/')
    }
    deny(x)
  }
})
test('body.g-l1', () => {
  for (const side of ['zh', 'en']) {
    const x = both()
    const row = slot(x, 'D-62', side)
    row[1] = row[1].replace('2_FIRST_3_DIRECT', '3_FIRST_2_DIRECT')
    deny(x)
  }
})
test('body.parity-controls', () => {
  for (const key of ['Q-35', 'D-34', 'D-74', 'D-70', 'D-75', 'D-58', 'TST-015', 'MEM-011',
    'D-67', 'SEC-017', 'MOD-001', 'IDN-013', 'TST-023', 'OPS-011', 'IDN-001', 'RESERVED']) {
    const x = both()
    slot(x, key)[1] += '/EXTRA'
    deny(x)
  }
})
test('body.item-closure', () => {
  for (const n of seq(54)) {
    const x = both()
    x.q.target.body.items.splice(n - 1, 1)
    deny(x)
  }
  for (const value of [0, 1, 2]) {
    const x = scenario([-1], value)
    x.q.target.body.items = seq(54)
    deny(x)
  }
})
test('body.recomputed-tables', () => {
  const x = main()
  x.q.target.body.total[4]--
  deny(x)
  const y = main()
  y.q.tables.printed[2].push('MOD-016')
  deny(y)
})
test('body.no-unchecked-anchors', () => {
  for (let i = 0; i < 19; i++) {
    const x = main()
    x.q.target.body.gaps[i][1]++
    deny(x)
  }
  const x = both()
  x.q.target.body.gaps.pop()
  deny(x)
})
test('body.both-orders', () => {
  const first = scenario([-1, 0, 1], 3)
  const second = scenario([-1, 0, 2], 3)
  eq(first.q.target.body, second.q.target.body)
  eq(compare(first), compare(second))
  const dirty = second.q.source.body
  dirty.items.splice(1, 1)
  deny(second, 'STALE')
})

const previous = mask => mask < 0 ? [-1] : mask === 0 ? [-1, 0] : [-1, 0, mask]
function reverseTo(from, to) {
  const path = previous(to)
  return scenario([...path, from], to, 'RESTORE', path.length)
}
function checkEdge(a, b, direction) {
  const x = direction === 'RESTORE' ? reverseTo(a, b) : scenario(previous(a), b, direction)
  const observation = compare(x)
  eq(observation.branch, [b === 1 || b === 3, b === 2 || b === 3, false])
  assert.equal(observation.action, direction)
  assert.equal(observation.gates.g7, b === 1 || b === 3 ? 'MODELED' : 'HOLD')
}
test('edge.every-forward', () => {
  for (const [parent, candidates] of [[-1, [0, 1, 2, 3]], [0, [1, 2, 3]], [1, [3]], [2, [3]]]) {
    for (const to of candidates) checkEdge(parent, to, 'ADVANCE')
  }
})
test('edge.every-correction', () => {
  for (const [current, targets] of [[0, [-1]], [1, [-1, 0]], [2, [-1, 0]], [3, [-1, 0, 1, 2]]]) {
    for (const target of targets) checkEdge(current, target, 'CORRECT')
  }
})
test('edge.every-restoration', () => {
  for (const [current, targets] of [[0, [-1]], [1, [-1, 0]], [2, [-1, 0]], [3, [-1, 0, 1, 2]]]) {
    for (const target of targets) checkEdge(current, target, 'RESTORE')
  }
})
test('edge.forbidden-direction', () => {
  for (const [path, to, action] of [
    [[-1, 0, 1], 2, 'ADVANCE'], [[-1, 0, 2], 1, 'CORRECT'],
    [[-1, 0, 3], 0, 'ADVANCE'], [[-1], 0, 'CORRECT'],
    [[-1, 0], 0, 'ADVANCE'], [[-1, 0], 1, 'AUTO'],
  ]) deny(scenario(path, to, action))
})
test('edge.version-reuse', () => {
  const x = scenario([-1, 0, 3], 0, 'CORRECT')
  const entry = x.q.target
  entry.version = x.q.source.version
  entry.metadata[0] = entry.version
  entry.metadata[3] = 'S13-' + entry.version
  entry.metadata[4] = 'D-' + entry.version
  entry.correction[2] = entry.version
  deny(x)
})
test('edge.target-drift', () => {
  for (const field of ['version', 'issued', 'tick', 'prior', 'parent', 'index']) {
    const x = reverseTo(3, 0)
    x.q.target[field]++
    deny(x)
  }
})
test('edge.chronology', () => {
  const x = reverseTo(3, 1)
  x.q.target.tick = x.q.source.tick
  deny(x)
  x.q.target.tick = 101
  deny(x)
  const y = reverseTo(3, 2)
  y.q.target.correction[1]--
  deny(y)
  const z = both()
  z.q.target.metadata[4] = z.q.source.metadata[4]
  deny(z)
})
test('edge.stale-head', () => {
  const x = both()
  x.q.source = cp(x.history[0])
  deny(x, 'STALE')
  const y = main()
  y.q.source.metadata[2] = 'LEGACY'
  deny(y, 'STALE')
})
test('edge.history-drift', () => {
  const x = reverseTo(3, 2)
  x.history[1].body.en[0][1] += '!'
  deny(x, 'ISOLATE')
  const y = both()
  y.history.splice(0, 1)
  deny(y, 'ISOLATE')
  const z = both()
  z.history.push(z.history[0])
  deny(z, 'ISOLATE')
})
test('edge.foreign-predecessor', () => {
  deny(scenario([-1, 0, 2, 3], 1, 'RESTORE', 3))
  deny(scenario([-1, 0, 3], 1, 'RESTORE'))
  deny(scenario([-1, 0, 3], 0, 'CORRECT', 2))
})
test('edge.preserve-every-cut', () => {
  for (const field of ['branch', 'generation', 'epoch', 'deletion', 'restriction', 'noCloud',
    'vendor', 'custody', 'code', 'event']) {
    const x = reverseTo(3, 0)
    x.q.after[field]++
    deny(x)
  }
  const y = reverseTo(3, 0)
  y.q.after.state = 'C19'
  deny(y)
})
test('edge.no-notice-revival', () => {
  for (const state of ['VALID', 'SUCCESSOR']) {
    hold(observe(reverseTo(3, 2), state))
    hold(observe(scenario([-1, 0, 1], 0, 'CORRECT'), state))
    deny(observe(both(), state), 'ISOLATE')
  }
})
test('edge.both-cuts', () => {
  for (const [state, informed] of [['VALID', true], ['SUCCESSOR', true], ['INVALID', false], ['C19', false]]) {
    const x = observe(scenario([-1, 0, 1], 3), state)
    eq(compare(x).branch, [true, !informed, informed])
    const y = observe(reverseTo(3, 1), state)
    eq(compare(y).branch, [true, false, informed])
  }
})
test('edge.correction-continues', () => {
  const x = reverseTo(3, 1)
  const history = [...x.history, x.q.target]
  const y = scenario([-1], 0)
  y.history = history
  y.q.source = cp(history.at(-1))
  y.q.target = edition(6, 3, 'ADVANCE')
  y.q.evidence = evidence(6, 3)
  eq(compare(stamp(y)).branch, [true, true, false])
  y.history[4].correction[4]--
  deny(y, 'ISOLATE')
})
test('gate.strata', () => {
  for (let mask = 0; mask < 4; mask++) {
    const x = compare(scenario([-1], mask))
    for (const [key, n, enabled] of [['BASE', 35, true], ['42', 36, mask & 1],
      ['43', 2, mask & 2], ['BOTH', 2, mask === 3]]) {
      eq(x.summary[key], { seen: enabled ? n : 0, failed: 0, unknown: 0, disabled: enabled ? 0 : n })
    }
    assert.equal(x.gates.i6, mask & 1 ? 'MODELED' : 'DISABLED')
    assert.equal(x.gates.g7, mask & 1 ? 'MODELED' : 'HOLD')
    assert.ok(!x.decisionEligible && !x.authorized)
  }
})
test('gate.no-disabled-simulation', () => {
  for (const id of ['AP-06', 'C19-25', 'G-I6', 'ID-T12-43', 'INVALID-RETURN']) {
    const x = main()
    item(x, id)[6] = true
    deny(x, 'ISOLATE')
    const y = both()
    item(y, id).splice(5, 3, 'DISABLED', false, false)
    deny(y, 'ISOLATE')
  }
})
test('gate.unknown-stratum', () => {
  const x = both()
  item(x, 'TST-022-43').splice(5, 3, 'UNOBSERVED', false, false)
  const res = compare(x)
  assert.equal(res.gates.i6, 'MODELED')
  assert.equal(res.gates.g7, 'HOLD')
  eq(res.summary['43'], { seen: 1, failed: 0, unknown: 1, disabled: 0 })
})
test('gate.every-observation', () => {
  const x = both()
  for (const row of x.q.evidence) {
    row[7] = false
    assert.equal(compare(x).gates.g7, 'HOLD')
    row[7] = true
    row[6] = false
    row[5] = 'FAILED'
    assert.equal(compare(x).gates.g7, 'FAILED')
    row[6] = true
    row[5] = 'SEEN'
  }
})
test('gate.failed-with-disabled', () => {
  const x = main()
  item(x, 'E-12').splice(5, 3, 'FAILED', false, true)
  const r = compare(x)
  assert.equal(r.gates.pre, 'FAILED')
  assert.equal(r.gates.i6, 'DISABLED')
  assert.equal(r.gates.g7, 'FAILED')
})
test('gate.stage-limits', () => {
  for (const [id, previous, blocked] of [
    ['G4', 'pre', 'g4'], ['G5', 'g4', 'g5'], ['E-6', 'g5', 'g6'],
    ['X6b', 'g6', 'i6'], ['ID-T13', 'i6', 'g7'],
  ]) {
    const x = both()
    item(x, id)[6] = false
    const r = compare(x)
    assert.equal(r.gates[previous], 'MODELED')
    assert.equal(r.gates[blocked], 'HOLD')
    assert.equal(r.gates.g7, 'HOLD')
  }
})
test('gate.no-count-only', () => {
  const x = both()
  x.q.evidence.pop()
  deny(x, 'ISOLATE')
  const y = both()
  y.q.evidence[0] = cp(y.q.evidence[1])
  deny(y, 'ISOLATE')
  const z = both()
  item(z, 'G6')[0] = 'G7'
  deny(z, 'ISOLATE')
})
test('gate.bind-row', () => {
  for (const [index, value] of [[1, '42'], [2, 1], [3, 5], [4, 1], [5, 'PASS'], [7, 1]]) {
    const x = both()
    item(x, 'I1-A')[index] = value
    deny(x, 'ISOLATE')
  }
})

test('edge.detect-tick-only', () => {
  const x = reverseTo(3, 0)
  x.q.target.tick++
  deny(x)
})
test('edge.non-time-drift', () => {
  for (const field of ['version', 'issued', 'prior', 'parent', 'index']) {
    const x = reverseTo(3, 0)
    x.q.target[field]++
    deny(x)
  }
})
test('gate.old-version', () => {
  const x = both()
  const y = x.q.target
  y.version += 80
  y.metadata[0] = y.version
  y.metadata[3] = 'S13-' + y.version
  y.metadata[4] = 'D-' + y.version
  y.correction[2] = y.version
  deny(x, 'ISOLATE')
})
test('gate.other-series', () => {
  const x = both()
  x.q.scope.series += 1
  deny(x, 'ISOLATE')
})
test('gate.other-operator', () => {
  const x = both()
  x.q.scope.operator += 80
  deny(x, 'ISOLATE')
})
test('gate.stale-cut', () => {
  const x = both()
  x.cut.noCloud++
  x.q.after.noCloud++
  deny(x, 'ISOLATE')
})
test('gate.foreign-evidence', () => {
  const x = scenario([-1, 0, 1], 3)
  const y = scenario([-1, 0, 2], 3)
  x.q.evidence[0] = y.q.evidence[0]
  deny(x, 'ISOLATE')
})
test('gate.unknown-contradiction', () => {
  const x = both()
  item(x, 'G6')[5] = 'UNOBSERVED'
  deny(x, 'ISOLATE')
})
test('gate.order-independent', () => {
  const x = both()
  const baseline = compare(x)
  x.q.evidence.reverse()
  eq(compare(x), baseline)
})
test('edge.history-bound', () => {
  const x = main()
  const path = [edition(1, -1, 'SEED')]
  for (let i = 2; i <= 8; i++) path.push(edition(i, i % 2 ? -1 : 0, i % 2 ? 'CORRECT' : 'ADVANCE'))
  x.history = path
  x.q.source = cp(path.at(-1))
  x.q.target = edition(9, 1, 'ADVANCE')
  x.q.evidence = evidence(9, 1)
  hold(stamp(x))
})

test('cut.no-implicit-pass', () => {
  const x = both()
  x.q.evidence = x.q.evidence.filter(row => row[1] !== 'CUT')
  deny(x, 'ISOLATE')
})
test('cut.distinct-ceilings', () => {
  for (let mask = 0; mask < 4; mask++) {
    const x = scenario([-1], mask)
    eq(compare(x).summary.CUT, { seen: mask & 1 ? 7 : 6, failed: 0, unknown: 0, disabled: mask & 1 ? 0 : 1 })
  }
})
test('cut.failed-observations', () => {
  for (const [key, , , stage] of probes) {
    for (const index of [0, 1]) {
      const x = both()
      item(x, key)[9][index] = 'EXCEEDED'
      const result = compare(x)
      assert.equal(result.gates[stage], 'FAILED')
      assert.equal(result.gates.g7, 'FAILED')
      eq(result.summary.CUT, { seen: 6, failed: 1, unknown: 0, disabled: 0 })
    }
  }
})
test('cut.absent-is-unknown', () => {
  for (const [key, , , stage] of probes) {
    for (const index of [0, 1]) {
      const x = both()
      item(x, key)[9][index] = null
      const result = compare(x)
      assert.equal(result.gates[stage], 'HOLD')
      assert.equal(result.gates.g7, 'HOLD')
      eq(result.summary.CUT, { seen: 6, failed: 0, unknown: 1, disabled: 0 })
    }
  }
})
test('cut.invalid-pair', () => {
  const x = both()
  swap(item(x, 'A-B'), 9, item(x, 'B-D'), 9)
  deny(x, 'ISOLATE')
  const y = main()
  item(y, 'F-CD')[9] = ['ONE_VISIBLE', 'NO_REPLAY']
  deny(y, 'ISOLATE')
  const z = both()
  item(z, 'G-ALL').splice(5, 3, 'UNOBSERVED', false, false)
  deny(z, 'ISOLATE')
})
test('cut.an-earlier-bar', () => {
  const x = both()
  item(x, 'F-CD')[9][1] = null
  item(x, 'A-B')[9] = [null, 'EXCEEDED']
  eq(compare(x).gates, { pre: 'MODELED', g4: 'FAILED', g5: 'FAILED', g6: 'FAILED', i6: 'FAILED', g7: 'FAILED' })
})

test('edge.boundary-chronology', () => {
  for (const delta of [0, -1]) {
    const x = reverseTo(3, 0)
    x.q.target.tick = x.q.source.tick + delta
    x.q.target.correction[5] = x.q.target.tick
    deny(stamp(x))
  }
})
test('edge.no-metadata-substitute', () => {
  const x = reverseTo(3, 0)
  const target = x.q.target
  target.issued++
  target.metadata[1]++
  deny(stamp(x))
})
test('edge.no-cross-switch-swap', () => {
  for (const [left, right] of [[1, 2], [2, 1]]) {
    for (const action of ['ADVANCE', 'CORRECT']) deny(scenario([-1, 0, left], right, action))
  }
})
test('edge.eighth-complete', () => {
  const history = [
    edition(1, -1, 'SEED'), edition(2, 0, 'ADVANCE'), edition(3, 1, 'ADVANCE'),
    edition(4, 3, 'ADVANCE'), edition(5, 2, 'CORRECT'), edition(6, 3, 'ADVANCE'),
  ]
  history.push(edition(7, 1, 'RESTORE', history[2]))
  const x = { history, cut: cp(snapshot), q: { ...both().q, source: cp(history[6]),
    target: edition(8, 3, 'ADVANCE'), evidence: evidence(8, 3) } }
  const seen = compare(observe(x, 'C19'))
  eq(seen.branch, [true, true, false])
  assert.equal(seen.gates.g7, 'MODELED')
  x.history[6].prior = 2
  x.history[6].correction[4] = 2
  x.q.source = cp(history[6])
  deny(stamp(x), 'ISOLATE')
})
test('body.switch-pauses', () => {
  for (const mask of [0, 1, 2, 3]) {
    const x = scenario([-1], mask)
    for (const choices of [range('UC-', 24), ['UC-17', 'UC-22', 'UC-23', 'UC-24']]) {
      eq(run(x, { choices }), { code: 'HOLD', effect: false, release: 'HOLD', decisionEligible: false })
    }
    assert.equal(run(x, { unsafe: true, c05: true }).code, 'ISOLATE')
  }
})
test('gate.disabled-under-bar', () => {
  const x = main()
  item(x, 'G6')[5] = 'FAILED'
  item(x, 'G-ALL')[9] = [null, null]
  eq(compare(x).gates, { pre: 'MODELED', g4: 'MODELED', g5: 'MODELED', g6: 'FAILED', i6: 'DISABLED', g7: 'FAILED' })
})
test('gate.earlier-gap', () => {
  const x = both()
  item(x, 'I1-D').splice(5, 3, 'UNOBSERVED', false, false)
  eq(compare(x).gates, { pre: 'HOLD', g4: 'HOLD', g5: 'HOLD', g6: 'HOLD', i6: 'HOLD', g7: 'HOLD' })
  item(x, 'X6a')[5] = 'FAILED'
  assert.equal(compare(x).gates.g7, 'FAILED')
})
test('cut.unobserved-pair', () => {
  const x = both()
  const row = item(x, 'G-ALL')
  row.splice(5, 3, 'UNOBSERVED', false, false)
  row[9] = [null, null]
  assert.equal(compare(x).gates.g7, 'HOLD')
  row[5] = 'DISABLED'
  deny(x, 'ISOLATE')
})
test('cut.record-shape', () => {
  for (const pair of [null, [], [null], [false, false], ['LOCAL_ID', 'NO_SEND', null]]) {
    const x = both()
    item(x, 'A-B')[9] = pair
    deny(x, 'ISOLATE')
  }
  const x = both()
  item(x, 'J05').push([null, null])
  deny(x, 'ISOLATE')
})
test('cut.no-transfer', () => {
  const x = observe(scenario([-1, 0, 1], 3), 'SUCCESSOR')
  const y = observe(scenario([-1, 0, 1], 3), 'C19')
  item(x, 'F-CD')[8] = item(y, 'F-CD')[8]
  deny(x, 'ISOLATE')
})
test('gate.full-record-identity', () => {
  for (const field of ['branch', 'generation', 'vendor', 'deletion', 'restriction', 'custody']) {
    const x = both()
    x.cut[field]++
    x.q.after[field]++
    deny(x, 'ISOLATE')
    eq(compare(stamp(x)).branch, [true, true, false])
  }
})

test('hold.rebound-frontier', () => {
  // Keep request and all evidence current. Rejection must come from the cut.
  for (const patch of [{ event: 4 }, { frontier: 'UNKNOWN' }, { replay: false },
    { frontier: 'PENDING' }, { noCloud: 0 }, { state: 'SUCCESSOR' }, { state: 'UNKNOWN', event: 71 }]) {
    const x = both()
    Object.assign(x.cut, patch)
    x.q.after = cp(x.cut)
    deny(stamp(x), 'ISOLATE')
  }
})
test('hold.conflict-before-choice', () => {
  const x = both()
  x.cut.event = 4
  x.q.after = cp(x.cut)
  eq(run(stamp(x), { choices: ['UC-17'] }),
    { code: 'ISOLATE', effect: false, release: 'HOLD', decisionEligible: false })
})
test('hold.no-evidence-path', () => {
  const q = cmd()
  const p = attest(q)
  p.cut.event = 4
  assert.equal(submit(q, p).code, 'ISOLATE')
  p.cut.state = 'VALID'
  assert.equal(submit(q, p).code, 'ACCOUNTED')
})
