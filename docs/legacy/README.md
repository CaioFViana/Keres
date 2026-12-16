# Legacy design plans

Finished, superseded and not-yet-built design plans, kept for rationale. They describe the code
as it was when they were written, so a plan here is **not** a claim about the current product:
the code is the source of truth, and [`../product/`](../product/feature_inventory.md) and
[`../structure/`](../structure/file_structure.md) describe what Keres is today.

| Plan | Now |
| --- | --- |
| [Arc as a work](arc_medium_plan.md) | Implemented (phases 1–7) |
| [Branching parity](BRANCHING_PARITY_PLAN.md) | Implemented, route-scoped Timeline included |
| [Events](events_feature_plan.md) | Implemented (phases 1–6); example stories still lack a demonstrated Event |
| [Music in scenes](ALBUM_MUSICAL_PLAN.md) | Mostly implemented; Skia staff and song-to-singer link not done |
| [Packs](packs_feature_plan.md) | Implemented (phases 0–3); the §2.2 remap-completeness test is still pending |
| [Plots](PLOT_IMPLEMENTATION_PLAN.md) | Superseded — linear-only design, replaced by branching parity |
| [Sketch board](sketch_canvas_plan.md) | Implemented (code phases 1–5); device performance still unmeasured |
| [World Pieces](WORLD_PIECES_PLAN.md) | Implemented as the `WorldPiece` alias of `WorldRule` |
| [Charon extraction](sync_engine_extraction_plan.md) | Complete (phases 0–8); the engine lives in `packages/charon*` |
| [News and Timeline](news_posts_plan.md) | Phase 1 implemented (text + images); video and the web composer are later phases |
| [AI web research](ai_web_research_plan.md) | Planned, not implemented — kept as a proposal, no code exists |
| [Compiled story document](reader_document_plan.md) | Implemented (phases 1–9) — native in-app reading, text speed, wavy/shaky marks; desktop editor selection restore still deserves a real-browser pass |
| [Patch notes 1.10](PATCH_NOTES_1.10.md) | Summarised 1.10 notes; superseded by the 1.11 release cycle |
