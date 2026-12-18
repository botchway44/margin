"""The tests folder stays tidy (C-435; the rules are in tests/README.md).

Fails when (a) a `test_*.py` sits directly in `store/tests` and is not on TOP_LEVEL (the list only shrinks: each PR that moves test files into a domain
folder deletes their names from it, and when it is empty the rule is absolute), (b) two `test_*.py` files anywhere under `tests/` share a basename (pytest's
default import mode needs unique basenames), (c) an `__init__.py` sits in a tests folder (ALLOWED_INIT names the one that must), (d) a test file finds its own
folder with `Path(__file__).parent` or `parents[N]` instead of `helpers/repo_paths.py` (ALLOWED_OWN_PATH names the ones that must, none today)."""

import re
from collections import Counter

from repo_paths import TESTS

# Every test file that sat directly in tests/ when this test was written (this file lives in repo/, so it is not on the list). Delete a name when its file moves.
TOP_LEVEL = frozenset(
    """
test_agent_cli.py test_agent_compact.py test_agent_memory.py test_agent_run_fallback.py test_approval_confirm.py test_approval_confirm_unit.py
test_approval_replace.py test_artifacts.py test_artifacts_docx.py test_artifacts_unit_p1.py test_artifacts_unit_p2.py test_artifacts_unit_p3.py
test_autopins.py test_background_jobs_off.py test_background_jobs_wiring.py test_board_permissions.py test_board_routes.py test_board_templates.py
test_bridge.py test_browser_daemon_control.py test_browser_files.py test_browser_files_routes.py test_browser_local_evil.py test_browser_local_real.py
test_browser_proxy_unit.py test_browser_real.py test_browser_upload.py test_browser_wall.py test_buildid.py test_buildid_unit.py test_bulk_count.py
test_catchup.py test_catchup_routes_unit_p1.py test_catchup_routes_unit_p2.py test_changes.py test_chat_artifacts.py test_chat_dir.py
test_chat_path.py test_chat_reveal.py test_chat_tools_unit.py test_chatdirs.py test_chatfolder.py test_client_gone.py test_connector_health.py
test_connector_permissions.py test_connectors.py test_consolidate.py test_consolidate_unit_p1.py test_consolidate_unit_p2.py
test_consolidate_unit_p3.py test_consolidate_unit_p4.py test_context_parts.py test_cron_unit_p1.py test_cron_unit_p2.py test_cron_unit_p3.py
test_cron_unit_p4.py test_cron_unit_p5.py test_datadir.py test_datadir_unit_p1.py test_datadir_unit_p2.py test_datadir_unit_p3.py
test_diagram_sources.py test_diagrams.py test_digest.py test_downloads.py test_downloads_api.py test_downloads_change.py
test_downloads_choose_again.py test_downloads_queue.py test_downloads_real_store.py test_downloads_routes_queue.py test_egress_local.py
test_egress_proxy.py test_episode_routes.py test_episodes.py test_fence_gap.py test_fence_job_json.py test_fence_jobs.py test_fence_network_rules.py
test_fence_own_mac.py test_fence_probe.py test_fence_profile.py test_fence_profile_ancestors.py test_fence_run.py test_fence_run_memory.py
test_fence_s10_review.py test_fence_scope.py test_fence_scope_alias_absent.py test_fence_scope_paths.py test_fence_scope_runs.py test_fence_stream.py
test_files_page.py test_files_page_unit_p1.py test_files_page_unit_p2.py test_files_page_unit_p3.py test_files_page_unit_p5.py test_first_word.py
test_firstrun_state.py test_fit_one_rule.py test_folderguard.py test_folderguard_http.py test_folderguard_nofolder.py test_folderguard_vectors.py
test_folderguard_workspaces.py test_folderstate_unit.py test_fts.py test_fts_chats.py test_fts_files_ledger_digest.py test_fts_files_unit_p1.py
test_fts_files_unit_p2.py test_fts_unit_p1.py test_fts_unit_p2.py test_fts_unit_p3.py test_fts_unit_p4.py test_fts_unit_p5.py test_fts_unit_p6.py
test_google.py test_google_more.py test_google_reconnect_tag.py test_google_sheets.py test_google_sheets_write.py test_groups_to_projects.py
test_importer.py test_importer_unit_p1.py test_importer_unit_p2.py test_inside_casefold.py test_instance_unit_p1.py test_instance_unit_p2.py
test_instance_unit_p3.py test_job_follow_delete.py test_job_follow_delete_review.py test_job_follow_delete_round2.py test_job_parent_project.py
test_jobfolders.py test_jobfolders_review.py test_jobfolders_workspace_rules.py test_jobindex.py test_jobnotes.py test_jobparent.py
test_jobparent_unit_p1.py test_jobparent_unit_p2.py test_jobparent_unit_p3.py test_jobrebuild.py test_jobrecord_unit_p1.py test_jobrecord_unit_p2.py
test_jobrecords_unit_p1.py test_jobrecords_unit_p2.py test_jobwork.py test_keychain_switch.py test_launchagent_unit_p1.py test_launchagent_unit_p2.py
test_launchagent_unit_p3.py test_launchagent_unit_p4.py test_launchagent_unit_p5.py test_launchagent_unit_p6.py test_ledger.py
test_ledger_digest_unit_p1.py test_ledger_digest_unit_p2.py test_ledger_digest_unit_p3.py test_ledger_digest_unit_p4.py test_ledger_digest_unit_p5.py
test_ledger_digest_unit_p6.py test_limits.py test_link_scan.py test_llama_profile.py test_llama_profile_default_deny.py
test_llama_profile_follow_ups.py test_llama_profile_sandbox.py test_llama_projects.py test_llama_worktrees.py test_llama_wrap_models.py
test_llama_wrap_real.py test_local_access.py test_local_access_server.py test_local_guard.py test_low_disk_pause.py test_mask_sensitive.py test_mcp.py
test_me_consolidate.py test_me_consolidate_own_words.py test_me_consolidate_pins.py test_me_consolidate_review.py test_me_declined_more.py
test_me_job_more.py test_memory.py test_memory_eval_long.py test_memory_eval_offline.py test_memory_eval_workspaces.py test_memory_files_unit_p1.py
test_memory_files_unit_p2.py test_memory_files_unit_p3.py test_memory_files_unit_p4.py test_memory_files_unit_p5.py test_memory_golden.py
test_memory_notes_job_folder.py test_memory_notes_more.py test_memory_page.py test_memory_page_routes.py test_memory_scopes.py test_memory_tree.py
test_model_activity.py test_model_activity_days.py test_model_activity_range.py test_model_activity_unit_p1.py test_model_activity_unit_p2.py
test_model_catalog.py test_model_catalog_json.py test_model_choice_parity.py test_model_fit_bands.py test_model_gate.py test_model_health.py
test_model_health_unit_p1.py test_model_health_unit_p2.py test_model_retry.py test_model_retry_unit_p1.py test_model_retry_unit_p2.py
test_model_search.py test_model_sweep.py test_model_switch.py test_model_waits.py test_models_catalog_route.py test_models_delete.py
test_models_fit.py test_models_manifest.py test_models_protect.py test_models_state.py test_needs_you.py test_no_vendor_names.py
test_node_writer_unit_p1.py test_node_writer_unit_p2.py test_notebook.py test_notebook_rank_unit_p1.py test_notebook_rank_unit_p2.py
test_notebook_rank_unit_p3.py test_notebook_rebuild.py test_notebook_restore.py test_notebook_restore_review.py test_notebook_resume_unit.py
test_notebook_routes_moved.py test_notify_guard.py test_notify_guard_unit.py test_notify_send_unit_p1.py test_notify_send_unit_p2.py
test_notify_sender_choice.py test_ondemand.py test_page_token_routes.py test_pager_unit_p1.py test_pager_unit_p2.py test_pager_unit_p3.py
test_paging.py test_paths_one_place.py test_pin_observer.py test_pins.py test_pins_edit.py test_pins_followups.py test_pins_followups_privacy.py
test_pins_followups_probes.py test_pins_keep.py test_pins_routes.py test_precommit_format.py test_precommit_lint.py test_precommit_staged.py
test_prefs.py test_prefs_routes_moved.py test_principles.py test_principles_unit.py test_privacy.py test_providers.py test_read_channel.py
test_read_channel_shell.py test_run_sh_bound_files.py test_run_sh_model_files.py test_run_sh_wrap.py test_runchat.py test_runlog.py
test_safefile_folderstate.py test_safefile_unit.py test_sandbox_real.py test_sandbox_unit.py test_schedule.py test_schedule_idle.py
test_search_config_routes_moved.py test_search_engines.py test_server_backlog.py test_server_env_lock_race.py test_server_env_two_writers.py
test_shell_fence_bypasses.py test_shell_fence_system.py test_shell_jobs_route.py test_shell_limits.py test_shell_routes.py test_shell_scan_vectors.py
test_shell_stream_route.py test_signed_in_permission.py test_small_lane.py test_small_lane_wiring.py test_sourcelog.py test_store.py test_summarize.py
test_summarize_background.py test_summarize_routes.py test_taskchat_unit.py test_tasks.py test_tasks_open.py test_textunits_unit.py test_tool_jobs.py
test_toolcalls_unit_p1.py test_toolcalls_unit_p2.py test_toolcalls_unit_p3.py test_tools_runtime.py test_toolsources.py test_traces.py
test_transfer.py test_transfer_unit_p1.py test_transfer_unit_p2.py test_transfer_unit_p3.py test_tree_facts_digit_names.py test_tree_facts_unit_p1.py
test_tree_facts_unit_p2.py test_tree_facts_unit_p3.py test_tree_facts_unit_p4.py test_tree_facts_unit_p5.py test_tree_facts_unit_p6.py
test_tree_nodes_unit_p1.py test_tree_nodes_unit_p2.py test_tree_nodes_unit_p3.py test_tree_quote_counters.py test_tree_render_unit_p1.py
test_tree_render_unit_p2.py test_tree_render_unit_p3.py test_tree_render_unit_p4.py test_tree_render_unit_p5.py test_tree_render_unit_p6.py
test_tree_routes_unit.py test_tree_upgrade_unit_p1.py test_updates_needs.py test_updates_routes.py test_version_hook.py test_versions.py
test_versions_guard.py test_versions_review.py test_wall_hint.py test_watcher.py test_watcher_real.py test_watcher_routes_moved.py test_webtools.py
test_workspace.py test_workspace_files.py test_workspace_isolation.py test_workspace_notes.py test_workspace_of_race.py test_workspace_ops.py
test_workspace_review.py test_workspace_routes.py test_workspaces.py test_workspaces_compare.py test_workspaces_legacy.py test_workspaces_migrate.py
test_workspaces_review.py test_workspaces_snapshot.py test_zstd_pure.py
""".split()
)
ALLOWED_INIT = frozenset(
    {"evals/memeval/__init__.py"}
)  # the eval harness is a package (`from memeval import ...`); pythonpath puts evals/ on sys.path
ALLOWED_OWN_PATH: frozenset[str] = frozenset()
OWN_PATH = re.compile(
    r"Path\(__file__\)(\.resolve\(\))?\.parents?\b|os\.path\.dirname\(__file__\)"
)


def _test_files() -> list[str]:
    return sorted(
        str(p.relative_to(TESTS))
        for p in TESTS.rglob("test_*.py")
        if "__pycache__" not in p.parts
    )


def test_no_test_file_sits_in_the_tests_root_unless_it_is_on_the_list() -> None:
    top = {p.name for p in TESTS.glob("test_*.py")}
    assert not top - TOP_LEVEL, (
        f"put a new test in its domain folder, not in tests/ itself: {sorted(top - TOP_LEVEL)}"
    )
    assert not TOP_LEVEL - top, (
        f"these files moved or were deleted: remove them from TOP_LEVEL: {sorted(TOP_LEVEL - top)}"
    )


def test_two_test_files_never_share_a_basename() -> None:
    counts = Counter(name.rsplit("/", 1)[-1] for name in _test_files())
    twice = sorted(n for n, c in counts.items() if c > 1)
    assert not twice, (
        f"pytest imports test files by basename: rename one of each pair: {twice}"
    )


def test_a_tests_folder_has_no_init_file() -> None:
    found = {
        str(p.relative_to(TESTS))
        for p in TESTS.rglob("__init__.py")
        if "__pycache__" not in p.parts
    }
    assert found <= ALLOWED_INIT, (
        f"no __init__.py in tests folders (it changes how pytest imports the files): {sorted(found - ALLOWED_INIT)}"
    )


def test_a_test_finds_files_through_repo_paths_not_its_own_folder() -> None:
    me = "repo/test_tests_layout.py"
    bad = [
        name
        for name in _test_files()
        if name != me
        and name not in ALLOWED_OWN_PATH
        and OWN_PATH.search((TESTS / name).read_text(encoding="utf-8"))
    ]
    assert not bad, (
        f"use helpers/repo_paths.py (REPO, SRC, TESTS, VECTORS, FIXTURES, GOLDEN, EVALS), not Path(__file__).parent or parents[N]: {bad}"
    )
