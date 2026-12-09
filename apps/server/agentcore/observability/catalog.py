"""Auto-maintained event catalog for product AI logs.

Source of truth for event *names* currently emitted via ``logger.*``.
Regenerate with::

    uv run python scripts/sync_log_event_registry.py

Do not hand-edit the ``EVENTS`` list — add field/description enrichments
via ``KEY_FIELDS`` / ``KEY_DESC`` in the sync script, then re-run.
"""

from __future__ import annotations

from agentcore.observability.events import EventSpec, FieldType

# fields empty means name-only registration.
EVENTS: list[EventSpec] = [
    EventSpec(name='account.cloud_chat_context_failed'),
    EventSpec(name='account.cloud_models_failed'),
    EventSpec(name='account.cloud_read_failed'),
    EventSpec(name='account.cloud_search_failed'),
    EventSpec(
        name='account.rules_memory_cache_hit',
        description='prepare rules/memory 命中进程快照缓存',
        fields={
            'degraded': FieldType('bool'),
            'folder_id': FieldType('str'),
            'topic_count': FieldType('int'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='account.rules_memory_cache_miss',
        description=(
            'prepare rules/memory 只读缓存未命中（空注入；不 await 云；origin 可标历史 execution_ha'
            'rvest 行）'
        ),
        fields={
            'folder_id': FieldType('str'),
            'origin': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='account.rules_memory_cache_seed',
        description='账户 rules/memory 快照写入进程缓存（非回合暖）',
        fields={
            'degraded': FieldType('bool'),
            'folder_id': FieldType('str'),
            'memory_file_count': FieldType('int'),
            'topic_count': FieldType('int'),
            'ttl_seconds': FieldType('float'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='account.rules_memory_hibernate_rewarm_failed'),
    EventSpec(
        name='account.rules_memory_warm_failed',
        description='warm 拉取 rules/memory 部分失败（degraded seed）',
        fields={
            'error': FieldType('str'),
            'folder_id': FieldType('str'),
            'part': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='approval.delegation_grant'),
    EventSpec(name='approval.denied_reuse'),
    EventSpec(name='approval.file_grant_refused'),
    EventSpec(name='approval.preview_enrich_failed'),
    EventSpec(
        name='approval.sandbox_auto_pass',
        fields={
            'tool': FieldType('str'),
        },
    ),
    EventSpec(name='approval.session_file_trust'),
    EventSpec(name='approval.session_host_trust'),
    EventSpec(
        name='approval.timeout',
        fields={
            'tool': FieldType('str'),
        },
    ),
    EventSpec(name='approval.turn_grant_refused'),
    EventSpec(name='ask_user.list_arg_rejected'),
    EventSpec(name='ask_user.not_exclusive'),
    EventSpec(name='attach.cursor_replay'),
    EventSpec(name='attachment.archive_failed'),
    EventSpec(name='attachment.archive_head_failed'),
    EventSpec(name='attachment.archive_read_failed'),
    EventSpec(name='attachment.archive_unpacked'),
    EventSpec(name='attachment.archive_write_failed'),
    EventSpec(name='attachment.binary_missing_workspace_path'),
    EventSpec(name='attachment.conversation_cloud_failed'),
    EventSpec(name='attachment.conversation_cloud_unexpected_status'),
    EventSpec(name='attachment.conversation_db_unavailable'),
    EventSpec(name='attachment.extract_failed'),
    EventSpec(name='attachment.extract_spawn_failed'),
    EventSpec(name='attachment.native_image_read_failed'),
    EventSpec(name='attachment.pdfminer_failed'),
    EventSpec(name='attachment.persist_failed'),
    EventSpec(name='attachment.pinned_entry_failed'),
    EventSpec(name='attachment.preparse_failed'),
    EventSpec(name='attachment.preparse_ok'),
    EventSpec(name='attachment.preparse_read_failed'),
    EventSpec(name='attachment.preparse_scanned'),
    EventSpec(name='attachment.resident_missing'),
    EventSpec(name='attention.signal_failed'),
    EventSpec(
        name='attention.signalled',
        description=(
            '「在等你」信号已发（阻塞卡）；push_outcome = delivered / undelivered / skipped_mobile_'
            'online / not_requested，pushed 只在真有设备收下时为 true'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'interaction_id': FieldType('str'),
            'kind': FieldType('str'),
            'push_outcome': FieldType('str'),
            'pushed': FieldType('bool'),
            'state': FieldType('str'),
        },
    ),
    EventSpec(name='audit.degraded'),
    EventSpec(name='audit.permission_axes_change_failed'),
    EventSpec(name='audit.retention_swept'),
    EventSpec(name='auth.email_code_sent'),
    EventSpec(name='auth.email_verified'),
    EventSpec(
        name='auth.login_failed',
        description='敏感操作审计：登录失败（password/unknown/locked/mfa/role；无明文凭据）',
        fields={
            'method': FieldType('str'),
            'platform': FieldType('str'),
            'reason': FieldType('str'),
            'subject': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='auth.mfa_enrolled',
        description='敏感操作审计：Admin MFA 绑定确认成功',
        fields={
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='auth.mfa_recovery_used',
        description='敏感操作审计：Admin MFA 恢复码成功消费',
        fields={
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='auth.password_reset'),
    EventSpec(name='auth.password_reset_requested'),
    EventSpec(name='auth.refresh_retention_swept'),
    EventSpec(name='auth.register'),
    EventSpec(name='auth.register_code_sent'),
    EventSpec(name='auth.session_revoked'),
    EventSpec(name='auth.sessions_revoke_all'),
    EventSpec(name='auth.sessions_revoke_others'),
    EventSpec(name='billing.allowance_invalidated'),
    EventSpec(
        name='billing.background_byok_provider_error',
        description=(
            '后台 chrome 因非重试配置形失败将用户 BYOK 服务商标为 error（设置页红色徽章；error 字段'
            '表示写库失败）'
        ),
        fields={
            'error': FieldType('str'),
            'provider_id': FieldType('str'),
            'purpose': FieldType('str'),
            'reason': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='billing.background_platform_auth_fallback',
        description='后台 chrome 平台 key 被上游 auth 拒绝后一次回落用户 BYOK',
    ),
    EventSpec(
        name='billing.background_quota_skip',
        description=(
            '后台 chrome 平台额度用尽而跳过（静默降级，不冒泡用户面）；declared_recovery_sec = 上游'
            '自己申报的恢复秒数，空表示这次拒绝没给日期'
        ),
        fields={
            'declared_recovery_sec': FieldType('float'),
            'error': FieldType('str'),
            'purpose': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='billing.background_skip_turn_auth_dead'),
    EventSpec(
        name='billing.call_quota_refused',
        description='逐调用配额闸拒绝一次平台代付上游调用（云内联与 sidecar 代理同粒度）',
        fields={
            'dimension': FieldType('str'),
            'limit': FieldType('int'),
            'model': FieldType('str'),
            'scenario': FieldType('str'),
            'used': FieldType('int'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='browser.close_all_timeout',
        description='停机 close_all 超过墙钟上限，放弃等待交重启/reaper',
        fields={
            'session_count': FieldType('int'),
            'timeout_seconds': FieldType('float'),
        },
    ),
    EventSpec(name='browser.desktop_bridge_probe_error'),
    EventSpec(name='browser.desktop_bridge_probe_failed'),
    EventSpec(name='browser.desktop_bridge_turn_applied'),
    EventSpec(name='browser.desktop_bridge_turn_cleared'),
    EventSpec(name='browser.desktop_bridge_turn_incomplete'),
    EventSpec(name='browser.keyframe_write_failed'),
    EventSpec(name='browser.live_attached'),
    EventSpec(name='browser.live_detached'),
    EventSpec(name='browser.observer_gone_failed'),
    EventSpec(name='browser.observer_ready_failed'),
    EventSpec(name='browser.proxy_decision'),
    EventSpec(name='browser.proxy_started'),
    EventSpec(name='browser.proxy_stopped'),
    EventSpec(name='browser.reaper_error'),
    EventSpec(name='browser.reaper_swept'),
    EventSpec(name='browser.registry_close_failed'),
    EventSpec(name='browser.registry_created'),
    EventSpec(name='browser.registry_dropped'),
    EventSpec(name='browser.registry_unbound_run'),
    EventSpec(name='browser.rpc_event_handler_error'),
    EventSpec(name='browser.rpc_nonjson'),
    EventSpec(name='browser.screencast_start_failed'),
    EventSpec(name='browser.screencast_started'),
    EventSpec(name='browser.screencast_stopped'),
    EventSpec(name='browser.session_closed'),
    EventSpec(
        name='browser.session_open_failed',
        description=(
            '浏览器会话握手失败（API 侧）；error / error_type 为包装异常。runsc 探针失败看 sandboxd'
            '.health_failed'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'error': FieldType('str'),
            'error_type': FieldType('str'),
        },
    ),
    EventSpec(name='browser.session_opened'),
    EventSpec(name='browser.unbind_run_failed'),
    EventSpec(name='byok.decrypt_failed'),
    EventSpec(name='byok.key_malformed'),
    EventSpec(name='chat.active_meter_load_failed'),
    EventSpec(name='chat.assistant_placeholder_failed'),
    EventSpec(name='chat.assistant_placeholder_idempotent'),
    EventSpec(name='chat.continue_complete'),
    EventSpec(name='chat.continue_error'),
    EventSpec(name='chat.continue_start'),
    EventSpec(name='chat.incomplete_persist_failed'),
    EventSpec(name='chat.incomplete_persist_skipped'),
    EventSpec(name='chat.incomplete_persisted'),
    EventSpec(name='chat.local_derived_provider_unavailable'),
    EventSpec(
        name='chat.local_presence_gate',
        fields={
            'reason': FieldType('str'),
            'root_id': FieldType('str'),
            'user': FieldType('str'),
        },
    ),
    EventSpec(name='chat.local_turn_abort_noop'),
    EventSpec(name='chat.local_turn_aborted'),
    EventSpec(name='chat.local_turn_begin'),
    EventSpec(name='chat.local_turn_harvest_claim_continue'),
    EventSpec(name='chat.local_turn_harvest_idempotent'),
    EventSpec(name='chat.local_turn_idempotent_race'),
    EventSpec(
        name='chat.local_turn_recorded',
        description=(
            '本机 sidecar 回写落库。失败时带 error_code / error_type（异常类名，不进用户面）；成功'
            '路径通常无这两键'
        ),
        fields={
            'chars': FieldType('int'),
            'conversation_id': FieldType('str'),
            'error_code': FieldType('str'),
            'error_type': FieldType('str'),
            'finish_reason': FieldType('str'),
            'message_id': FieldType('str'),
            'rounds': FieldType('int'),
        },
    ),
    EventSpec(name='chat.local_turn_reuse_paired_user'),
    EventSpec(name='chat.local_turn_skip_synthetic_user'),
    EventSpec(name='chat.local_turn_tool_failures'),
    EventSpec(name='chat.local_turn_user_idempotent'),
    EventSpec(name='chat.pause_snapshot_failed'),
    EventSpec(
        name='chat.prepare_local_io_abort',
        fields={
            'detail': FieldType('str'),
            'reason': FieldType('str'),
        },
    ),
    EventSpec(
        name='chat.prepare_phase',
        description='prepare/assemble 分段耗时（phase + ms；每 phase 一行）',
        fields={
            'ms': FieldType('int'),
            'phase': FieldType('str'),
        },
    ),
    EventSpec(name='chat.regenerate_error'),
    EventSpec(
        name='chat.regenerate_rejected',
        description='regenerate 早退拒绝（会话不存在 / 目标非用户消息或已删除）；排前端传错 id',
        fields={
            'conversation_id': FieldType('str'),
            'found_role': FieldType('str'),
            'message_id': FieldType('str'),
            'reason': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='chat.resume_complete',
        description='暂停恢复回合收尾（终态带协作计数；STOP 终结不带）',
        fields={
            'boundary_yields': FieldType('int'),
            'delegated': FieldType('bool'),
            'duration_ms': FieldType('int'),
            'escalations': FieldType('int'),
            'finish_reason': FieldType('str'),
            'revises': FieldType('int'),
            'scope_signals': FieldType('int'),
        },
    ),
    EventSpec(name='chat.resume_error'),
    EventSpec(name='chat.resume_start'),
    EventSpec(name='chat.stream_error'),
    EventSpec(name='chat.stream_segment_flush_failed'),
    EventSpec(
        name='chat.title_degraded',
        description=(
            '铸题未产出模型标题；persisted=false 未写入 conversations.title（保持空以便后续回合再铸'
            '），persisted=true 为历史语义（曾把 fallback_title 落库）；reason=rate_limit/timeout/e'
            'mpty_model_title/gate_* 归因'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'persisted': FieldType('bool'),
            'reason': FieldType('str'),
            'title_chars': FieldType('int'),
        },
    ),
    EventSpec(name='chat.title_failed'),
    EventSpec(name='chat.title_schedule_failed'),
    EventSpec(
        name='chat.turn_complete',
        description='回合收尾（含 Phase-0 延迟：prepare/assemble/ttft_*；model/credential_source）',
        fields={
            'assemble_ms': FieldType('int'),
            'boundary_yields': FieldType('int'),
            'credential_source': FieldType('str'),
            'delegated': FieldType('bool'),
            'duration_ms': FieldType('int'),
            'escalations': FieldType('int'),
            'finish_reason': FieldType('str'),
            'generation_ms': FieldType('int'),
            'input_tokens': FieldType('int'),
            'model': FieldType('str'),
            'output_tokens': FieldType('int'),
            'prepare_ms': FieldType('int'),
            'provider_id': FieldType('str'),
            'reply_preview': FieldType('str'),
            'revises': FieldType('int'),
            'rounds': FieldType('int'),
            'scope_signals': FieldType('int'),
            'ttft_content_ms': FieldType('int'),
            'ttft_reasoning_ms': FieldType('int'),
            'workers': FieldType('int'),
        },
    ),
    EventSpec(name='chat.turn_paused'),
    EventSpec(
        name='chat.turn_start',
        description=(
            '回合起点（preview/chars/history）。stream_path_reason 只出现在纯云端 POST。 no_local_e'
            'ngine / no_local_target'
        ),
        fields={
            'chars': FieldType('int'),
            'history': FieldType('int'),
            'location': FieldType('str'),
            'preview': FieldType('str'),
            'stream_path_reason': FieldType('str'),
            'via': FieldType('str'),
        },
    ),
    EventSpec(
        name='chat.zero_output_send_delete_failed',
        description=(
            '本发零产出回滚硬删失败（助手或 user 行未去掉）；客户端仍可能撤泡，重载以库为准'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'message_id': FieldType('str'),
            'user_message_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='chat.zero_output_send_deleted',
        description=(
            '本发新建 user + 空失败助手（无思考/正文/工具/派工）已硬删，发送在库里当没发生；cost_ev'
            'ents 留下。error_code 仅观测，不闸'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'error_code': FieldType('str'),
            'message_id': FieldType('str'),
            'user_message_id': FieldType('str'),
        },
    ),
    EventSpec(name='chat_context.model_resolve_failed'),
    EventSpec(name='chat_context.sidecar_fetch_failed'),
    EventSpec(name='chat_context.sidecar_unavailable'),
    EventSpec(name='chat_context.window_unknown_no_ticket'),
    EventSpec(
        name='checkpoint.finalized',
        description=(
            'ask_user 挂起已落帧。n_questions / n_options 为 normalize 后卡面结构（空 choice 已降为'
            ' text；题上误写的 label 已收进 options）'
        ),
        fields={
            'card': FieldType('str'),
            'checkpoint_id': FieldType('str'),
            'intent': FieldType('str'),
            'n_options': FieldType('int'),
            'n_questions': FieldType('int'),
        },
    ),
    EventSpec(name='checkpoint.persist_failed'),
    EventSpec(name='checkpoint.persist_unavailable'),
    EventSpec(name='checkpoint.repeated_stop_close'),
    EventSpec(name='citations.invalid_ledger_ref'),
    EventSpec(name='citations.ledger_delta_failed'),
    EventSpec(name='citations.ledger_lookup_failed'),
    EventSpec(name='citations.ledger_snapshot_failed'),
    EventSpec(name='citations.out_of_range'),
    EventSpec(name='client_tool.cancel_pushed'),
    EventSpec(name='client_tool.rehang'),
    EventSpec(name='compaction.cooldown_skip'),
    EventSpec(
        name='compaction.done',
        description='长对话压缩成功（folded/kept/summary_chars）',
        fields={
            'conversation_id': FieldType('str'),
            'folded': FieldType('int'),
            'kept': FieldType('int'),
            'summary_chars': FieldType('int'),
            'trigger_input_tokens': FieldType('int'),
        },
    ),
    EventSpec(name='compaction.dull_line'),
    EventSpec(name='compaction.dull_line_failed'),
    EventSpec(
        name='compaction.failed',
        description='长对话压缩失败（顶层异常；不推水位）',
        fields={
            'conversation_id': FieldType('str'),
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='compaction.near_ceiling'),
    EventSpec(name='compaction.near_ceiling_failed'),
    EventSpec(
        name='compaction.schedule_failed',
        description='压缩调度 due 判定异常',
        fields={
            'conversation_id': FieldType('str'),
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='compaction.shutdown_timeout',
        description='停机 flush 在飞 fold 超时（best-effort，取消剩余 task）',
        fields={
            'pending': FieldType('int'),
            'timeout_seconds': FieldType('float'),
        },
    ),
    EventSpec(
        name='compaction.timeout',
        description='长对话压缩 LLM 超时（空摘要；不推水位）',
        fields={
            'conversation_id': FieldType('str'),
        },
    ),
    EventSpec(name='consult.cache_seeded'),
    EventSpec(name='consult.hit'),
    EventSpec(name='consult.miss'),
    EventSpec(name='consult.name_shadowed'),
    EventSpec(name='consult.reuse'),
    EventSpec(name='consult.rule_fetch_failed'),
    EventSpec(name='context_cut.committed'),
    EventSpec(name='context_cut.previewed'),
    EventSpec(name='context_cut.undone'),
    EventSpec(
        name='conversation.created',
        description=(
            'POST /v1/conversations 受理一次新建；client_request_id 为空表示该客户端没传幂等键，ide'
            'mpotent_hit=true 表示这次重复请求原样返回了首次那条（没新建、没跑回合）'
        ),
        fields={
            'client_request_id': FieldType('str'),
            'conversation_id': FieldType('str'),
            'folder_id': FieldType('str'),
            'idempotent_hit': FieldType('bool'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='conversation.permission_axes_changed'),
    EventSpec(name='conversation.restored'),
    EventSpec(name='conversation.trash_purged'),
    EventSpec(name='conversation_edits.load_failed'),
    EventSpec(name='conversation_log.read'),
    EventSpec(name='conversation_log.read_failed'),
    EventSpec(name='conversation_log.search'),
    EventSpec(name='conversation_log.search_failed'),
    EventSpec(name='conversation_stream.run_backlog_drop'),
    EventSpec(name='conversation_stream.run_published'),
    EventSpec(name='conversation_stream.signal_backlog_drop'),
    EventSpec(name='conversation_stream.signal_publish_failed'),
    EventSpec(name='conversation_stream.signal_published'),
    EventSpec(
        name='conversation_stream.unwatch',
        description='对话级 SSE 断开；duration_ms=连接总长，idle_ms=距上一帧/心跳（含 : ping）',
        fields={
            'conversation_id': FieldType('str'),
            'duration_ms': FieldType('int'),
            'http_req_id': FieldType('str'),
            'idle_ms': FieldType('int'),
            'mode': FieldType('str'),
            'started_at': FieldType('str'),
        },
    ),
    EventSpec(
        name='conversation_stream.watch',
        description=(
            '仅 follow 模式（GET /stream?follow=true）开始跟播；attach 不走这条，看 event_sink.atta'
            'ch'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'http_req_id': FieldType('str'),
            'message_id': FieldType('str'),
            'mode': FieldType('str'),
            'started_at': FieldType('str'),
            'watchers': FieldType('int'),
        },
    ),
    EventSpec(
        name='cost.currency_mixed',
        description=(
            '同一钱袋汇总到两种币种（平台模型漏配 curated CNY 卡）；无 FX 不可相加，保留首个'
        ),
        fields={
            'bucket': FieldType('str'),
            'currencies': FieldType('list'),
            'kept': FieldType('str'),
        },
    ),
    EventSpec(name='cost.inprocess_call_enqueue_failed'),
    EventSpec(name='cost.interrupt_reconcile_skipped'),
    EventSpec(name='cost.ledger_ack_failed'),
    EventSpec(name='cost.ledger_corrupt_quarantine_failed'),
    EventSpec(name='cost.ledger_drain_before_reconcile_failed'),
    EventSpec(name='cost.ledger_drain_failed'),
    EventSpec(name='cost.ledger_drain_loop_error'),
    EventSpec(name='cost.ledger_drained'),
    EventSpec(name='cost.ledger_drainer_no_loop'),
    EventSpec(name='cost.ledger_drainer_started'),
    EventSpec(name='cost.ledger_drainer_stopped'),
    EventSpec(name='cost.ledger_enqueue_failed'),
    EventSpec(name='cost.ledger_enqueue_tmp_cleanup_failed'),
    EventSpec(name='cost.ledger_enqueued'),
    EventSpec(name='cost.ledger_record_corrupt'),
    EventSpec(name='cost.ledger_record_invalid'),
    EventSpec(name='cost.ledger_record_read_failed'),
    EventSpec(
        name='cost.ledger_write_failed',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='cost.message_column_write_failed'),
    EventSpec(
        name='cost.prefix_cache',
        description=(
            '前缀缓存实测（hit_ratio 命中率 + breach/breach_section 击穿归因 + reusable/forfeited +'
            ' tools_changed；cache_reported=false 表示上游没报缓存，不等于 0% 命中）；debug 级：默'
            '认 info 查不到，生产看 llm.call 的 prefix_breach'
        ),
        fields={
            'breach': FieldType('str'),
            'breach_section': FieldType('str'),
            'cache_hit_tokens': FieldType('int'),
            'cache_reported': FieldType('bool'),
            'chain_calls': FieldType('int'),
            'changed_sections': FieldType('list'),
            'forfeited_tokens': FieldType('int'),
            'hit_ratio': FieldType('float'),
            'input_tokens': FieldType('int'),
            'model': FieldType('str'),
            'prompt_chars': FieldType('int'),
            'prompt_messages': FieldType('int'),
            'reusable_basis': FieldType('str'),
            'reusable_tokens': FieldType('int'),
            'scenario': FieldType('str'),
            'stable_prefix_chars': FieldType('int'),
            'stable_prefix_messages': FieldType('int'),
            'tools_changed': FieldType('bool'),
            'tools_count': FieldType('int'),
        },
    ),
    EventSpec(name='cost.pricing_fallback'),
    EventSpec(name='cost.pricing_prefix_match'),
    EventSpec(
        name='cost.prompt_assembled',
        description='系统提示装配观测（段 chars + section_digests + assembly_hash；零行为副作用）',
        fields={
            'assembly_hash': FieldType('str'),
            'scope': FieldType('str'),
            'section_digests': FieldType('dict'),
            'sections': FieldType('dict'),
            'total_chars': FieldType('int'),
        },
    ),
    EventSpec(
        name='cost.recorded',
        description='回合落账成功（含 by_role 角色拆解）',
        fields={
            'by_role': FieldType('dict'),
            'models': FieldType('list'),
            'runs': FieldType('int'),
            'total_nano': FieldType('int'),
            'total_usd': FieldType('float'),
        },
    ),
    EventSpec(
        name='cost.tools_offered',
        description='发给模型的工具 schema JSON 体积（scope=ceo_turn|worker_run；只观测不闸）',
    ),
    EventSpec(name='db.migration_check_failed'),
    EventSpec(name='db.migration_upgrade_failed'),
    EventSpec(name='db.migrations_branched'),
    EventSpec(name='db.migrations_ok'),
    EventSpec(name='db.migrations_pending'),
    EventSpec(name='db.migrations_unmanaged'),
    EventSpec(name='db.migrations_upgrade_noop'),
    EventSpec(name='db.migrations_upgraded'),
    EventSpec(name='db.ping_failed'),
    EventSpec(
        name='db.pool_checkout_slow',
        description='连接归还过慢（持有超过阈值；含 checkout 时上下文）',
        fields={
            'agent_id': FieldType('str'),
            'conversation_id': FieldType('str'),
            'held_s': FieldType('float'),
            'pool': FieldType('str'),
            'run_id': FieldType('str'),
            'stack': FieldType('list'),
            'task_name': FieldType('str'),
            'trace_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='db.pool_exhausted_snapshot',
        description='连接池枯竭快照：当前持有者上下文/已持时长（非 readiness）',
        fields={
            'capacity': FieldType('int'),
            'checked_out': FieldType('int'),
            'holders': FieldType('list'),
            'pool': FieldType('str'),
        },
    ),
    EventSpec(name='db.pool_tracker_no_timeout_hook'),
    EventSpec(name='db.schema_orm_ahead'),
    EventSpec(
        name='delegate.context_capped',
        description='上下文管线帽触发（site + 原长/切后长或条数；不落正文）',
        fields={
            'execution_id': FieldType('str'),
            'final_chars': FieldType('int'),
            'final_count': FieldType('int'),
            'original_chars': FieldType('int'),
            'original_count': FieldType('int'),
            'site': FieldType('str'),
        },
    ),
    EventSpec(name='delegation.grant_issued'),
    EventSpec(name='delegation.grant_revoked'),
    EventSpec(name='deploy.multi_worker_refused'),
    EventSpec(name='desk_folder_label.cloud_failed'),
    EventSpec(name='desk_folder_label.load_failed'),
    EventSpec(name='desk_map.backend_failed'),
    EventSpec(name='desk_map.path_failed'),
    EventSpec(name='desktop.external_mount_request'),
    EventSpec(name='desktop.external_mount_timeout'),
    EventSpec(name='desktop.host_op_request'),
    EventSpec(name='desktop.host_op_timeout'),
    EventSpec(
        name='desktop.mcp_list_cache_hit',
        description='MCP list 命中进程内缓存（含 cache_scope / duration_ms）',
        fields={
            'cache_scope': FieldType('str'),
            'conversation_id': FieldType('str'),
            'degraded': FieldType('bool'),
            'duration_ms': FieldType('int'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='desktop.mcp_list_cache_miss',
        description=(
            'MCP list 只读缓存未命中（prepare/resume；不发 ClientTool；origin 可标历史 execution_ha'
            'rvest 行）'
        ),
        fields={
            'cache_scope': FieldType('str'),
            'conversation_id': FieldType('str'),
            'detail': FieldType('str'),
            'duration_ms': FieldType('int'),
            'origin': FieldType('str'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='desktop.mcp_list_cache_seed',
        description='MCP list 结果写入进程内缓存（非回合暖）',
        fields={
            'cache_scope': FieldType('str'),
            'conversation_id': FieldType('str'),
            'degraded': FieldType('bool'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='desktop.mcp_list_degraded',
        description='MCP list 超时或降级（带 duration_ms）',
        fields={
            'detail': FieldType('str'),
            'duration_ms': FieldType('int'),
            'failed_servers': FieldType('int'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='desktop.mcp_list_ok',
        description='MCP list 成功（duration_ms / tool_count）',
        fields={
            'duration_ms': FieldType('int'),
            'failed_servers': FieldType('int'),
            'ready_servers': FieldType('int'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(name='desktop.mcp_op_request'),
    EventSpec(name='desktop.mcp_op_timeout'),
    EventSpec(name='desktop.mcp_server_failed'),
    EventSpec(
        name='disk.high_watermark',
        description='宿主挂载点用量达到阈值（默认 80%）；/readyz body 可观测但不参与 200/503',
        fields={
            'free_bytes': FieldType('int'),
            'fstype': FieldType('str'),
            'overlay': FieldType('bool'),
            'path': FieldType('str'),
            'reason': FieldType('str'),
            'suppressed': FieldType('int'),
            'threshold_pct': FieldType('float'),
            'total_bytes': FieldType('int'),
            'used_pct': FieldType('float'),
        },
    ),
    EventSpec(
        name='disk.probe_failed',
        description='读磁盘水位失败（水位缺测；同样不翻转 /readyz 状态）',
        fields={
            'error': FieldType('str'),
            'path': FieldType('str'),
            'suppressed': FieldType('int'),
        },
    ),
    EventSpec(name='edit.collision'),
    EventSpec(name='edit.scope_rejected'),
    EventSpec(name='email.dev_outbound'),
    EventSpec(name='email.send_failed'),
    EventSpec(name='email.sent'),
    EventSpec(name='email.smtp_unconfigured_registration'),
    EventSpec(name='email.unconfigured'),
    EventSpec(
        name='engine.ceiling_finalize',
        description='收敛治理：硬顶强制收尾（reason=max_rounds 轮预算耗尽 / token_budget）',
        fields={
            'reason': FieldType('str'),
            'rounds': FieldType('int'),
            'thrashing': FieldType('bool'),
            'token_budget': FieldType('int'),
            'tokens': FieldType('int'),
        },
    ),
    EventSpec(name='engine.convergence_finalize'),
    EventSpec(name='engine.coordination_hold_end'),
    EventSpec(name='engine.degraded'),
    EventSpec(
        name='engine.delivery_idle_narrow_apply',
        description='Retired delivery-idle tool-narrow apply; emit site removed.',
    ),
    EventSpec(name='engine.finish_guard_rework'),
    EventSpec(name='engine.force_finalize_failed'),
    EventSpec(name='engine.force_finalize_hard_failed'),
    EventSpec(name='engine.force_finalize_skipped_empty'),
    EventSpec(name='engine.force_finalize_wall_timeout'),
    EventSpec(
        name='engine.llm_failed_terminal',
        description=(
            '引擎把本轮 LLM 失败收成 ERROR/DEGRADED。reason=error|degraded；origin=stream_round（ro'
            'und 异常）/ stream_aborted（流中断 salvage）；error_type / classified / error 与 engin'
            'e.llm_round_exception 对齐（中断无 type）'
        ),
        fields={
            'classified': FieldType('bool'),
            'error': FieldType('str'),
            'error_code': FieldType('str'),
            'error_type': FieldType('str'),
            'has_content': FieldType('bool'),
            'origin': FieldType('str'),
            'reason': FieldType('str'),
        },
    ),
    EventSpec(name='engine.llm_rate_limit_paused'),
    EventSpec(
        name='engine.llm_round_exception',
        description=(
            'ReAct 一轮 stream 在引擎侧抛了异常。叶子 fence 观测失败不得改写 inner 成败（见 llm.obs'
            'ervation_failed）；若仍缺 llm.call_failed，是引擎在收齐 chunk 之后崩了，不是观测通道。'
            'error_type=异常类名；classified=false 表示未纳入 AgentCoreError、用户面走兜底「出了点'
            '问题」；origin=stream_round；error 为截断异常字面（无正文）。未分类带 traceback（exc_i'
            'nfo）'
        ),
        fields={
            'classified': FieldType('bool'),
            'error': FieldType('str'),
            'error_code': FieldType('str'),
            'error_type': FieldType('str'),
            'origin': FieldType('str'),
        },
    ),
    EventSpec(name='engine.loop_finalize', description='收敛治理：强制收尾'),
    EventSpec(name='engine.loop_nudge', description='收敛治理：循环提醒'),
    EventSpec(name='engine.structured_reply_salvaged'),
    EventSpec(name='engine.token_budget_exhausted'),
    EventSpec(name='engine.tool_circuit_breaker'),
    EventSpec(name='engine.turn_steer_inject'),
    EventSpec(name='engine.unproductive_stop'),
    EventSpec(name='engine.validation_thrash_stop'),
    EventSpec(name='engine.window_compact'),
    EventSpec(name='engine.window_compact_failed'),
    EventSpec(name='engine.window_compact_project'),
    EventSpec(name='engine.window_compact_skip'),
    EventSpec(name='engine.window_compact_timeout'),
    EventSpec(name='evals.case_start'),
    EventSpec(name='evals.credentials_using_platform'),
    EventSpec(name='evals.dev_byok_lookup_failed'),
    EventSpec(name='evals.documents_purge_failed'),
    EventSpec(name='evals.documents_purge_skipped'),
    EventSpec(name='evals.run_case_failed'),
    EventSpec(
        name='event_loop.lag',
        description='事件环 sleep 超限（默认 ≥250ms）；lag_ms 即卡住多久',
        fields={
            'interval_s': FieldType('float'),
            'lag_ms': FieldType('int'),
            'suppressed': FieldType('int'),
            'threshold_ms': FieldType('int'),
        },
    ),
    EventSpec(
        name='event_loop.lag_summary',
        description='事件环 60s 摘要（max_lag_ms / over_threshold；沉默≠没探针）',
        fields={
            'max_lag_ms': FieldType('int'),
            'over_threshold': FieldType('int'),
            'samples': FieldType('int'),
            'threshold_ms': FieldType('int'),
            'window_s': FieldType('float'),
        },
    ),
    EventSpec(
        name='event_sink.attach',
        description=(
            'SSE 消费者 subscribe（连上）；mode=attach|follow|turn，与同 conversation_id+message_id'
            ' 的 event_sink.detach 对表'
        ),
        fields={
            'conversation_id': FieldType('str'),
            'http_req_id': FieldType('str'),
            'label': FieldType('str'),
            'message_id': FieldType('str'),
            'mode': FieldType('str'),
            'started_at': FieldType('str'),
        },
    ),
    EventSpec(
        name='event_sink.backpressure_drop',
        description='SSE 慢消费者弃最旧帧：首丢立刻一条，之后心跳，订阅结束冲余数',
        fields={
            'conversation_id': FieldType('str'),
            'dropped_delta': FieldType('int'),
            'dropped_total': FieldType('int'),
            'label': FieldType('str'),
            'message_id': FieldType('str'),
            'type': FieldType('str'),
        },
    ),
    EventSpec(
        name='event_sink.close',
        description='EventSink 真 close（开→关仅一条）；was_detached 区分先前仅断线 vs 仍附着收口',
        fields={
            'conversation_id': FieldType('str'),
            'message_id': FieldType('str'),
            'reason': FieldType('str'),
            'was_detached': FieldType('bool'),
        },
    ),
    EventSpec(
        name='event_sink.detach',
        description=(
            'SSE 消费者 detach（断线/排队无 waiter 等）；already_detached 区分幂等再 detach；durati'
            'on_ms=订阅后第几毫秒断开，idle_ms=距上一帧/心跳空闲（看门狗看空闲不是总长）；mode/http'
            '_req_id 与后续 attach 配对'
        ),
        fields={
            'already_detached': FieldType('bool'),
            'conversation_id': FieldType('str'),
            'duration_ms': FieldType('int'),
            'http_req_id': FieldType('str'),
            'idle_ms': FieldType('int'),
            'label': FieldType('str'),
            'message_id': FieldType('str'),
            'mode': FieldType('str'),
            'reason': FieldType('str'),
            'started_at': FieldType('str'),
        },
    ),
    EventSpec(name='event_sink.seq_backfill_failed'),
    EventSpec(name='favicon.fetch_failed'),
    EventSpec(name='file_delete.collision'),
    EventSpec(name='file_move.collision'),
    EventSpec(
        name='firehose.backpressure_drop',
        description='IM firehose 慢连接弃最旧帧：首丢立刻一条，之后心跳，订阅结束冲余数',
        fields={
            'dropped_delta': FieldType('int'),
            'dropped_total': FieldType('int'),
            'type': FieldType('str'),
            'user': FieldType('str'),
        },
    ),
    EventSpec(name='firehose.subscribe'),
    EventSpec(name='firehose.unsubscribe'),
    EventSpec(name='folder.tombstone_move_failed'),
    EventSpec(name='folder.tombstone_restore_failed'),
    EventSpec(name='folder_desk.cleanup_account'),
    EventSpec(name='folders.cloud_create_failed'),
    EventSpec(name='folders.cloud_delete_failed'),
    EventSpec(name='folders.cloud_get_failed'),
    EventSpec(name='folders.cloud_list_failed'),
    EventSpec(name='folders.list_failed'),
    EventSpec(name='folders.listed'),
    EventSpec(name='folders.owner_cloud_failed'),
    EventSpec(name='folders.owner_db_unavailable'),
    EventSpec(name='folders.resolve_failed'),
    EventSpec(name='folders.resolved'),
    EventSpec(name='folders.restored'),
    EventSpec(name='folders.trash_purged'),
    EventSpec(name='fulfill.attention_pushed'),
    EventSpec(name='fulfill.attention_seed_failed'),
    EventSpec(name='fulfill.attention_snapshot_pushed'),
    EventSpec(name='fulfill.delivered'),
    EventSpec(
        name='fulfill.grace_expired',
        description='重连宽限到点设备仍没回来：按当下真实状态重派一次，仍落空则结算原有 typed 失败',
        fields={
            'channel': FieldType('str'),
            'conversation_id': FieldType('str'),
            'request_id': FieldType('str'),
            'user': FieldType('str'),
        },
    ),
    EventSpec(name='fulfill.grant_roots_seeded'),
    EventSpec(
        name='fulfill.no_fulfiller',
        description=(
            '回合中途派单落空（reason=desktop_offline 桌面未连接 / root_not_held 桌面在线未声明该 r'
            'oot；第三态来源设备离线另见 fulfill.origin_offline）；紧跟 fulfill.reconnect_grace 者'
            '未结算'
        ),
        fields={
            'channel': FieldType('str'),
            'conversation_id': FieldType('str'),
            'devices': FieldType('int'),
            'origin_device': FieldType('str'),
            'reason': FieldType('str'),
            'root_id': FieldType('str'),
            'user': FieldType('str'),
        },
    ),
    EventSpec(name='fulfill.origin_offline'),
    EventSpec(name='fulfill.paused_card_settled_pushed'),
    EventSpec(name='fulfill.queue_account_snapshot_pushed'),
    EventSpec(name='fulfill.queue_full_close'),
    EventSpec(name='fulfill.queue_snapshot_pushed'),
    EventSpec(name='fulfill.receipt_device_offline'),
    EventSpec(
        name='fulfill.reconnect_grace',
        description=(
            '派单落空但该设备刚刚还在线（SSE 重连盲窗）：op 挂住不结算，等重连 rehang 重推；grace_s'
            'econds 为本次上限（已卡在该 op 自身 deadline 之内）'
        ),
        fields={
            'channel': FieldType('str'),
            'conversation_id': FieldType('str'),
            'grace_seconds': FieldType('float'),
            'origin_device': FieldType('str'),
            'request_id': FieldType('str'),
            'root_id': FieldType('str'),
            'user': FieldType('str'),
        },
    ),
    EventSpec(name='fulfill.register'),
    EventSpec(name='fulfill.root_declared'),
    EventSpec(name='fulfill.turn_activity_pushed'),
    EventSpec(name='fulfill.turn_activity_seed_failed'),
    EventSpec(name='fulfill.turn_activity_snapshot_pushed'),
    EventSpec(name='fulfill.unregister'),
    EventSpec(name='git.binary_ok'),
    EventSpec(name='git.binary_unavailable'),
    EventSpec(name='git.create_pr.ok'),
    EventSpec(name='git.credential_lookup_timeout'),
    EventSpec(name='git_credential.decrypt_failed'),
    EventSpec(name='git_credential.deleted'),
    EventSpec(name='git_credential.load_failed'),
    EventSpec(name='git_credential.upserted'),
    EventSpec(name='host.gui_empty_tree'),
    EventSpec(name='host.gui_password_denied'),
    EventSpec(name='host.gui_ref_stale'),
    EventSpec(name='host.gui_unattached'),
    EventSpec(name='host.gui_unsupported'),
    EventSpec(name='host.gui_user_abort'),
    EventSpec(name='host.keyframe_decode_failed'),
    EventSpec(name='host.keyframe_skipped_too_large'),
    EventSpec(name='host.keyframe_write_failed'),
    EventSpec(
        name='http.db_pool_exhausted',
        description='主库连接池耗尽（快失败 503，非 PG 宕机）',
        fields={
            'error': FieldType('str'),
            'method': FieldType('str'),
            'path': FieldType('str'),
        },
    ),
    EventSpec(
        name='http.readyz',
        description='/readyz 首次就绪或从失败恢复（状态翻转才记，避免探针刷屏）',
        fields={
            'database': FieldType('bool'),
            'ok': FieldType('bool'),
            'probe_ms': FieldType('int'),
            'redis': FieldType('bool'),
            'status': FieldType('str'),
            'unlogged_failures': FieldType('int'),
        },
    ),
    EventSpec(
        name='http.readyz_failed',
        description='/readyz 失败（每次 not_ready；database 硬依赖决定 503）',
        fields={
            'database': FieldType('bool'),
            'fail_count': FieldType('int'),
            'ok': FieldType('bool'),
            'probe_ms': FieldType('int'),
            'redis': FieldType('bool'),
            'status': FieldType('str'),
        },
    ),
    EventSpec(
        name='http.unhandled_error',
        description='HTTP 层未捕获异常',
        fields={
            'error': FieldType('str'),
            'method': FieldType('str'),
            'path': FieldType('str'),
        },
    ),
    EventSpec(name='inference.proxy_spend_enqueue_failed'),
    EventSpec(name='inference.proxy_spend_enqueued'),
    EventSpec(name='inference.proxy_spend_no_conversation'),
    EventSpec(name='inference.proxy_stream_error'),
    EventSpec(name='inference.proxy_upstream_error'),
    EventSpec(name='inference.web_search'),
    EventSpec(name='inference.web_search_failed'),
    EventSpec(name='interaction.orphan_after_terminal_failed'),
    EventSpec(name='interaction.orphan_write_failed'),
    EventSpec(name='interaction.orphaned_journal'),
    EventSpec(name='interaction.orphaned_registry'),
    EventSpec(name='interaction.settlement_prewrite_failed'),
    EventSpec(
        name='journal.append_failed',
        fields={
            'critical': FieldType('bool'),
            'error': FieldType('str'),
            'kind': FieldType('str'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(name='journal.envelope_stamp_failed'),
    EventSpec(
        name='journal.failure_pack_failed',
        description='journal-only 失败包写盘失败（best-effort，不打断回合）',
        fields={
            'error': FieldType('str'),
            'message_id': FieldType('str'),
            'trace_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.failure_pack_gc_expired',
        description='因超过 30 天 TTL 删除 logs/packs/<trace_id>/（成功清理，记下删了哪份）',
        fields={
            'path': FieldType('str'),
            'trace_id': FieldType('str'),
            'ttl_days': FieldType('int'),
        },
    ),
    EventSpec(
        name='journal.failure_pack_gc_failed',
        description='清理 30 天外 logs/packs 目录失败（只记日志）',
        fields={
            'error': FieldType('str'),
            'path': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.failure_pack_skipped',
        description='失败回合本应写 journal-only 包但跳过（missing_trace / invalid_trace）',
        fields={
            'conversation_id': FieldType('str'),
            'finish_reason': FieldType('str'),
            'message_id': FieldType('str'),
            'reason': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.failure_pack_written',
        description='失败回合 persist 成功后写出 journal-only 包（meta + redacted jsonl；无原文）',
        fields={
            'conversation_id': FieldType('str'),
            'finish_reason': FieldType('str'),
            'message_id': FieldType('str'),
            'path': FieldType('str'),
            'rows': FieldType('int'),
            'trace_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.live_seq_near_overflow',
        description='live-band seq 逼近或越过 overflow 段起点；只告警，不改分配',
        fields={
            'op': FieldType('str'),
            'overflow_start': FieldType('int'),
            'remaining': FieldType('int'),
            'seq': FieldType('int'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(name='journal.merge_append_live_band_full'),
    EventSpec(name='journal.persist_failed'),
    EventSpec(name='journal.sealed_at_pause'),
    EventSpec(
        name='journal.sealed_drop',
        description=(
            'pause 封盘后 execution 终态帧无法写入（无 event loop / 仍封的 host）；不允许静默丢弃'
        ),
        fields={
            'kind': FieldType('str'),
            'reason': FieldType('str'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.sealed_overflow',
        description='pause 封盘后的 run_*/execution_* 终态转到未封 overflow writer',
        fields={
            'kind': FieldType('str'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='journal.sealed_skip',
        description='pause 快照流在 seal 后被拒绝追加（trailing *_required 等，有意定格）',
        fields={
            'kind': FieldType('str'),
            'reason': FieldType('str'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm.call',
        description=(
            '单次 LLM 调用（latency/tokens/cost；prefix_breach 为同对话前缀归因，opening_vs_prev 为'
            '同用户跨对话的 tools+首条消息指纹；白付不进本行）'
        ),
        fields={
            'cache_hit_tokens': FieldType('int'),
            'cache_miss_tokens': FieldType('int'),
            'cost_nano': FieldType('int'),
            'finish_reason': FieldType('str'),
            'input_tokens': FieldType('int'),
            'latency_ms': FieldType('int'),
            'model': FieldType('str'),
            'opening_vs_prev': FieldType('str'),
            'output_tokens': FieldType('int'),
            'platform_credential_id': FieldType('str'),
            'prefix_breach': FieldType('str'),
            'prefix_breach_section': FieldType('str'),
            'reasoning_tokens': FieldType('int'),
            'scenario': FieldType('str'),
            'stream': FieldType('bool'),
            'system_fp': FieldType('str'),
            'tools_changed': FieldType('bool'),
            'tools_count': FieldType('int'),
            'tools_fp': FieldType('str'),
            'usage_keys': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm.call_failed',
        description=(
            'LLM 调用失败（model/credential_source；可取则带 provider_id / platform_credential_id）'
        ),
        fields={
            'credential_source': FieldType('str'),
            'error': FieldType('str'),
            'model': FieldType('str'),
            'platform_credential_id': FieldType('str'),
            'provider_id': FieldType('str'),
            'scenario': FieldType('str'),
        },
    ),
    EventSpec(name='llm.call_retried'),
    EventSpec(name='llm.client_error'),
    EventSpec(name='llm.empty_response'),
    EventSpec(
        name='llm.http_pool.warmed',
        description='出站 LLM HTTP 握手（GET /models；ok=False 为握手失败，不发补全）',
        fields={
            'host': FieldType('str'),
            'ok': FieldType('bool'),
        },
    ),
    EventSpec(name='llm.inference_envelope_relay'),
    EventSpec(name='llm.inference_unary_bypass'),
    EventSpec(
        name='llm.observation_failed',
        description=(
            '叶子旁路观测抛错（log_llm_call / log_llm_call_failed；chat fence 与 vision.read 同一 o'
            'bserve_emit）；已吞掉，不改写 inner 成败。hook=被调函数名'
        ),
        fields={
            'error': FieldType('str'),
            'error_type': FieldType('str'),
            'hook': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm.rate_limit_no_retry',
        description=(
            '429 冷却超出本次调用能等的上限，放弃重试。cooldown_sec / cooldown_source = 判定所依据'
            '的冷却及其来源：upstream_header（上游声明，reason=retry_after_too_large）/ local_backo'
            'ff（上游没带头，这个数是我们自己的退避链，reason=backoff_exceeds_budget）；交互回合 ch'
            'at/agent 无头或头>2s 立刻放弃（reason=interactive_fail_fast），不再走 2→4→8→16；retry_'
            'after_sec 只记上游声明值，无头时为 null；ceiling_sec = 该上限（后台一次性调用按剩余预'
            '算算，交互回合为 30s）'
        ),
        fields={
            'attempt': FieldType('int'),
            'ceiling_sec': FieldType('float'),
            'cooldown_sec': FieldType('float'),
            'cooldown_source': FieldType('str'),
            'provider': FieldType('str'),
            'reason': FieldType('str'),
            'retry_after_sec': FieldType('float'),
            'scenario': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm.request',
        description='LLM prompt 截断脱敏（需 LOG_LLM_BODIES）',
        fields={
            'model': FieldType('str'),
            'scenario': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm.response',
        description='LLM 回复截断脱敏（需 LOG_LLM_BODIES）',
        fields={
            'model': FieldType('str'),
            'scenario': FieldType('str'),
        },
    ),
    EventSpec(name='llm.retry_patience_ignored'),
    EventSpec(name='llm.router.close_failed'),
    EventSpec(name='llm.stream_aborted'),
    EventSpec(name='llm.stream_partial_disconnect'),
    EventSpec(
        name='llm.stream_stalled',
        description=(
            'LLM 流式空闲超时（model/credential_source；可取则带 provider_id / platform_credential_'
            'id）'
        ),
        fields={
            'committed': FieldType('bool'),
            'credential_source': FieldType('str'),
            'model': FieldType('str'),
            'platform_credential_id': FieldType('str'),
            'provider_id': FieldType('str'),
            'scenario': FieldType('str'),
        },
    ),
    EventSpec(name='llm.temperature_omitted_retry'),
    EventSpec(
        name='llm.tool_surface.limit_exceeded',
        description=(
            '平台凭据声明的上游工具面上限装不下当前装配的工具面；未发给上游、未自动裁剪。exceeded '
            '为触发的维度名；max_* 为声明值（未声明的维度为 null）'
        ),
        fields={
            'exceeded': FieldType('list'),
            'max_properties_per_tool': FieldType('int'),
            'max_properties_total': FieldType('int'),
            'max_tools': FieldType('int'),
            'platform_credential_id': FieldType('str'),
            'properties_per_tool_max': FieldType('int'),
            'properties_total': FieldType('int'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(name='llm.turn_auth_dead'),
    EventSpec(name='llm.upstream_error'),
    EventSpec(name='llm_model_profile.created'),
    EventSpec(name='llm_provider.created'),
    EventSpec(
        name='llm_provider.deleted',
        description='敏感操作审计：BYOK 服务商（含密钥）删除',
        fields={
            'provider_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='llm_provider.key_updated',
        description='敏感操作审计：BYOK API Key 轮换保存（无明文）',
        fields={
            'provider_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='llm_provider.test.failed'),
    EventSpec(name='llm_provider.test.ok'),
    EventSpec(name='llm_provider.test.probe_tools_failed'),
    EventSpec(name='llm_provider.test.start'),
    EventSpec(name='llm_provider.test.unhandled'),
    EventSpec(name='llm_provider.tested'),
    EventSpec(
        name='mcp.oauth_completed',
        fields={
            'server_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='mcp.oauth_started',
        fields={
            'server_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='mcp.remote_call',
        fields={
            'server_id': FieldType('str'),
            'tool': FieldType('str'),
        },
    ),
    EventSpec(
        name='mcp.remote_list_degraded',
        fields={
            'detail': FieldType('str'),
            'duration_ms': FieldType('int'),
            'failed_servers': FieldType('int'),
            'server_id': FieldType('str'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='mcp.remote_list_ok',
        fields={
            'duration_ms': FieldType('int'),
            'failed_servers': FieldType('int'),
            'ready_servers': FieldType('int'),
            'tool_count': FieldType('int'),
        },
    ),
    EventSpec(
        name='mcp.server_deleted',
        fields={
            'server_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='mcp.server_upserted',
        fields={
            'server_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='memory.always_quota_card'),
    EventSpec(name='memory.always_quota_card_failed'),
    EventSpec(name='memory.always_quota_card_suppressed'),
    EventSpec(name='memory.delete_failed'),
    EventSpec(name='memory.delete_skipped_no_cloud_api'),
    EventSpec(name='memory.list_failed'),
    EventSpec(name='memory.load_failed'),
    EventSpec(name='memory.on_demand_rules_load_failed'),
    EventSpec(name='memory.project_scopes_failed'),
    EventSpec(name='memory.save_failed'),
    EventSpec(name='memory.save_skipped_no_cloud_api'),
    EventSpec(name='memory.save_skipped_prepare_cache_only'),
    EventSpec(name='memory.scope_chain_failed'),
    EventSpec(name='memory.user_rules_load_failed'),
    EventSpec(name='memory.workspace_file_unreadable'),
    EventSpec(name='memory.workspace_rules_glob_failed'),
    EventSpec(name='memory.workspace_rules_truncated'),
    EventSpec(name='model_catalog.discovery_failed'),
    EventSpec(name='model_catalog.load_failed'),
    EventSpec(name='obs.span_export_failed'),
    EventSpec(name='obs.turn_spans'),
    EventSpec(name='observability.turn_metrics_write_failed'),
    EventSpec(name='package.egress_opened'),
    EventSpec(name='package.egress_proxy_decision'),
    EventSpec(name='package.egress_proxy_started'),
    EventSpec(name='package.egress_proxy_stopped'),
    EventSpec(name='package.netns_setup'),
    EventSpec(name='pipeline.continue_initial_seq_fallback'),
    EventSpec(name='pipeline.continue_start'),
    EventSpec(
        name='pipeline.error',
        description='回合管线未捕获异常',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='pipeline.resume_initial_seq_fallback'),
    EventSpec(name='pipeline.resume_open_tool_calls'),
    EventSpec(name='pipeline.resume_re_suspended'),
    EventSpec(name='pipeline.resume_rehydrated'),
    EventSpec(name='pipeline.resume_settled'),
    EventSpec(name='pipeline.resume_start'),
    EventSpec(name='platform.model_credentials_not_object'),
    EventSpec(name='platform.model_credentials_parse_failed'),
    EventSpec(name='platform_catalog.pricing_missing'),
    EventSpec(
        name='platform_pool.blocked',
        description=(
            '平台池成员 401 AuthError（封号或坏 key）或 403 RegionError 已摘除，需人工重新启用。Aut'
            'hError 不换号重试；403 允许 commit 前换号。CreditsError 走 cooling/exhausted'
        ),
        fields={
            'credential_id': FieldType('str'),
            'reason': FieldType('str'),
        },
    ),
    EventSpec(
        name='platform_pool.cooling',
        description=(
            '平台池成员因上游 429 或 CreditsError / 工作区月限进入 cooling/exhausted；recovery_at '
            '为 unix 秒（Retry-After，缺头则窗口 5h / 月耗尽用订阅月末）'
        ),
        fields={
            'credential_id': FieldType('str'),
            'limit_name': FieldType('str'),
            'recovery_at': FieldType('float'),
            'source': FieldType('str'),
            'status': FieldType('str'),
        },
    ),
    EventSpec(name='platform_pool.decrypt_failed'),
    EventSpec(
        name='platform_pool.failover',
        description=(
            '流式 commit 前换号：from_credential_id → to_credential_id（稳定账号 id，非 key）'
        ),
        fields={
            'from_credential_id': FieldType('str'),
            'to_credential_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='platform_pool.redis_fail_open',
        description=(
            '池状态 Redis 读写失败，本操当无记录（fail-open）；construct 失败则退回内存实现'
        ),
        fields={
            'error': FieldType('str'),
            'op': FieldType('str'),
        },
    ),
    EventSpec(name='platform_pool.reload_failed'),
    EventSpec(
        name='platform_pool.reloaded',
        description=(
            '平台池快照热更完成；成员签名（id/enabled/url/day/key hash）未变打 debug，变化才 info'
        ),
        fields={
            'members': FieldType('int'),
            'rows': FieldType('int'),
        },
    ),
    EventSpec(name='platform_pool.tool_surface_limits_invalid'),
    EventSpec(
        name='push.fcm_configured',
        description='FCM sender 装配成功；project_id 须与真机注册的 Firebase 项目一致',
        fields={
            'project_id': FieldType('str'),
        },
    ),
    EventSpec(name='push.fcm_init_failed'),
    EventSpec(name='push.fcm_send_error'),
    EventSpec(name='push.fcm_send_failed'),
    EventSpec(
        name='push.fcm_sent',
        description='FCM 已接收该设备的推送；message_id 可在 FCM 控制台续查「发了但没到」',
        fields={
            'device': FieldType('str'),
            'message_id': FieldType('str'),
        },
    ),
    EventSpec(name='push.fcm_token_error'),
    EventSpec(name='push.fcm_token_failed'),
    EventSpec(
        name='push.fcm_token_minted',
        description='服务账号 JWT 换 OAuth2 access token 成功（凭据可用；此后未达即非凭据问题）',
        fields={
            'expires_in': FieldType('int'),
            'project_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='push.fcm_token_stale',
        description='FCM 报 token 失效（404 / UNREGISTERED）→ 剪掉该设备',
        fields={
            'device': FieldType('str'),
            'status': FieldType('int'),
        },
    ),
    EventSpec(name='push.fcm_unconfigured'),
    EventSpec(
        name='push.notified',
        description=(
            '用户级推送扇出结果；accepted=0 表示一台都没送出（区分「压根没发」与「发了但没到」）'
        ),
        fields={
            'accepted': FieldType('int'),
            'devices': FieldType('int'),
            'failed': FieldType('int'),
            'pruned': FieldType('int'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='push.notify_failed'),
    EventSpec(
        name='push.skipped',
        description='推送未发出（reason=unconfigured 未配置推送 / no_devices 无注册设备）',
        fields={
            'reason': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='rate_limit.redis_fail_open',
        description=(
            'Redis 限流请求中途失败 → fail-open 放行本请求（可告警；与 construct 期 security.rate_l'
            'imit_redis_fallback 对偶）'
        ),
        fields={
            'count': FieldType('int'),
            'error': FieldType('str'),
            'prefix': FieldType('str'),
        },
    ),
    EventSpec(
        name='react.round_end',
        description='ReAct 轮结束（reasoning_tokens/tools）',
        fields={
            'done': FieldType('bool'),
            'input_tokens': FieldType('int'),
            'output_tokens': FieldType('int'),
            'reasoning_tokens': FieldType('int'),
            'round': FieldType('int'),
            'tools': FieldType('int'),
        },
    ),
    EventSpec(
        name='react.round_start',
        fields={
            'round': FieldType('int'),
        },
    ),
    EventSpec(name='react_loop.missing_turn_model'),
    EventSpec(name='recover.lease_failed'),
    EventSpec(name='redis.probe_failed'),
    EventSpec(name='resume.already_settled'),
    EventSpec(name='resume.claim_unresolved'),
    EventSpec(name='resume.deferred'),
    EventSpec(name='resume.deferred_failed'),
    EventSpec(name='resume.deferred_joined'),
    EventSpec(name='resume.deferred_started'),
    EventSpec(name='resume.settlement_prewrite_failed'),
    EventSpec(name='retention.conversation_purge_failed'),
    EventSpec(name='retention.folder_purge_failed'),
    EventSpec(name='retention.snapshot_caps_key_failed'),
    EventSpec(name='retention.snapshot_caps_pruned'),
    EventSpec(name='retention.sweep_purged'),
    EventSpec(
        name='run.captain_failed',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='run.terminal_duplicate_dropped'),
    EventSpec(name='sandbox.cloud_health_failed'),
    EventSpec(name='sandbox.cloud_health_ok'),
    EventSpec(
        name='sandbox.desk_closed',
        description='云桌 guest 已 kill+delete（lifespan close_all 或测试重置）',
        fields={
            'container_id': FieldType('str'),
            'workspace': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandbox.desk_process_started',
        description='云桌 guest 内已短 exec 拉起按对话记账的长驻进程',
        fields={
            'conversation_id': FieldType('str'),
            'process_id': FieldType('str'),
            'workspace': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandbox.desk_process_stopped',
        description='云桌 guest 内已短 exec 结束一条长驻进程',
        fields={
            'conversation_id': FieldType('str'),
            'process_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandbox.desk_processes_dropped',
        description='关停 desk 时丢掉该桌的进程登记（guest kill 收掉 pid）',
        fields={
            'count': FieldType('int'),
            'desks': FieldType('int'),
        },
    ),
    EventSpec(
        name='sandbox.desk_provision_failed',
        description=(
            '回合外开通云桌失败（不中断回合；execute 要求已注册桌）；error 为用户套话，code/cause '
            '为 sandboxd/runsc 原错'
        ),
        fields={
            'cause': FieldType('str'),
            'code': FieldType('str'),
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandbox.desk_reaped',
        description='空闲云桌 guest 已 kill+delete（盘保留；下次 prepare/attach 再创建）',
        fields={
            'container_id': FieldType('str'),
            'workspace': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandbox.desk_reaper_error',
        description='桌级 idle reap 扫一轮失败（不打死 browser_reaper 循环）',
    ),
    EventSpec(
        name='sandbox.desk_reaper_swept',
        description='桌级 idle reap 扫到并关掉了若干空闲 guest',
        fields={
            'closed': FieldType('int'),
        },
    ),
    EventSpec(
        name='sandbox.desk_started',
        description='云桌长寿命 guest 已 start-detach（会话键=工作区根）',
        fields={
            'container_id': FieldType('str'),
            'workspace': FieldType('str'),
        },
    ),
    EventSpec(name='sandbox.exec_env_probe_failed'),
    EventSpec(name='sandbox.health_check_failed'),
    EventSpec(name='sandbox.slot_busy'),
    EventSpec(name='sandbox.written_scan_failed'),
    EventSpec(name='sandbox.written_scan_truncated'),
    EventSpec(
        name='sandboxd.exec',
        description='sandboxd 已 ``runsc exec`` 进允许表解释器',
        fields={
            'bin': FieldType('str'),
            'container_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandboxd.exec_stdio',
        description='sandboxd 已 ``runsc exec`` stdio 进桌内驱动（不另起 guest）',
        fields={
            'bin': FieldType('str'),
            'container_id': FieldType('str'),
            'exec_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandboxd.health_failed',
        description='sandboxd 形状探针失败：shape=net（desk guest）；detail 为 runsc/ip 尾部',
        fields={
            'detail': FieldType('str'),
            'shape': FieldType('str'),
        },
    ),
    EventSpec(name='sandboxd.netns_setup'),
    EventSpec(name='sandboxd.netns_teardown'),
    EventSpec(
        name='sandboxd.package_proxy_failed',
        description='sandboxd 启动云桌出站 SSRF 代理失败（仍监听 socket）',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='sandboxd.peer_denied'),
    EventSpec(
        name='sandboxd.preview_proxy_failed',
        description='sandboxd 启动用户预览 HTTP/WS 反代失败（仍监听 socket）',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandboxd.preview_proxy_started',
        description='sandboxd 用户预览 HTTP/WS 反代已监听',
        fields={
            'host': FieldType('str'),
            'port': FieldType('int'),
        },
    ),
    EventSpec(
        name='sandboxd.preview_proxy_stopped',
        description='sandboxd 用户预览 HTTP/WS 反代已停止',
    ),
    EventSpec(
        name='sandboxd.preview_registered',
        description='sandboxd 已登记一条用户预览上游（guest bridge）',
        fields={
            'app_port': FieldType('int'),
            'conversation_id': FieldType('str'),
            'process_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandboxd.preview_unregistered',
        description='sandboxd 已去掉一条用户预览上游',
        fields={
            'conversation_id': FieldType('str'),
            'process_id': FieldType('str'),
        },
    ),
    EventSpec(name='sandboxd.ready'),
    EventSpec(name='sandboxd.rpc_denied'),
    EventSpec(name='sandboxd.rpc_error'),
    EventSpec(name='sandboxd.run'),
    EventSpec(
        name='sandboxd.start_detach',
        description='sandboxd 已 ``runsc run -d`` 拉起长寿命 guest',
        fields={
            'container_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sandboxd.start_detach_timeout',
        description='sandboxd ``runsc run -d`` 超过开机预算；已杀进程并 force-delete',
        fields={
            'container_id': FieldType('str'),
            'elapsed_seconds': FieldType('float'),
            'timeout_seconds': FieldType('float'),
        },
    ),
    EventSpec(name='sandboxd.started'),
    EventSpec(name='sandboxd.stopped'),
    EventSpec(name='search.engine_read_failed'),
    EventSpec(name='search.key_decrypt_failed'),
    EventSpec(name='search.key_malformed'),
    EventSpec(name='search.phase_duration'),
    EventSpec(name='search.quota_exceeded'),
    EventSpec(name='search.quota_record_failed'),
    EventSpec(
        name='search_cache.conversation_evicted',
        description=(
            '空闲 TTL 清掉另一会话的检索缓存；victim 记 evicted_conversation_id，不写 canonical con'
            'versation_id（本行发生在驱逐方请求的 contextvars 里）'
        ),
        fields={
            'evicted_conversation_id': FieldType('str'),
        },
    ),
    EventSpec(name='search_connection.connected'),
    EventSpec(name='search_connection.disconnected'),
    EventSpec(name='search_connection.needs_reconnect'),
    EventSpec(name='search_connection.note_failed'),
    EventSpec(name='search_connection.selected'),
    EventSpec(name='searxng.canary_empty'),
    EventSpec(name='searxng.canary_failed'),
    EventSpec(name='searxng.canary_ok'),
    EventSpec(name='searxng.reachable'),
    EventSpec(name='searxng.unreachable'),
    EventSpec(
        name='seat.code_voided',
        description='admin 作废一张未使用兑换码',
        fields={
            'code_id': FieldType('str'),
            'sku': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.codes_issued',
        description='admin 批量生成兑换码；明文只在该次响应返回',
        fields={
            'actor_id': FieldType('str'),
            'batch_id': FieldType('str'),
            'count': FieldType('int'),
            'sku': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.mail_failed',
        description='席位回执 / 提醒邮件发送失败；兑码本身已提交',
        fields={
            'error': FieldType('str'),
            'purpose': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.redeemed',
        description='付费席位兑码成功。kind = activate / renew / upgrade / defer_downgrade',
        fields={
            'code_id': FieldType('str'),
            'kind': FieldType('str'),
            'sku': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.reminded',
        description='到期前 3 天已向登录邮箱发出提醒',
        fields={
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.sweep_failed',
        description='本轮到期扫描整体失败，循环继续',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.sweep_user_failed',
        description='到期扫描处理单账号失败，其余账号继续',
        fields={
            'error': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='seat.swept',
        description='本轮到期扫描有实际变更（expired / pending / reminded）',
        fields={
            'expired': FieldType('int'),
            'pending': FieldType('int'),
            'reminded': FieldType('int'),
        },
    ),
    EventSpec(
        name='seat.tick',
        description='到期扫描对单账号执行 apply_pending 或 expire',
        fields={
            'kind': FieldType('str'),
            'plan': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='security.cookie_insecure'),
    EventSpec(name='security.cors_wildcard_credentials'),
    EventSpec(name='security.csrf_disabled'),
    EventSpec(
        name='security.csrf_rejected',
        description=(
            'Cookie 会话变更请求被 CSRF 拒（403）；reason=missing/malformed/expired/signature_misma'
            'tch，带 user_id 可归因到会话'
        ),
        fields={
            'client_platform': FieldType('str'),
            'client_version': FieldType('str'),
            'method': FieldType('str'),
            'path': FieldType('str'),
            'reason': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(name='security.insecure_jwt_secret'),
    EventSpec(name='security.rate_limit_redis_fallback'),
    EventSpec(name='server.shutdown'),
    EventSpec(
        name='server.shutdown_teardown_timeout',
        description='lifespan 抢救后的收尾超过 shutdown_teardown_seconds',
        fields={
            'timeout_seconds': FieldType('float'),
        },
    ),
    EventSpec(
        name='server.started',
        description=(
            '服务端启动完成；version（包元数据 semver）+ git_sha（构建期注入）标明该进程构建来源，'
            '与 GET /version 同源'
        ),
        fields={
            'git_sha': FieldType('str'),
            'host': FieldType('str'),
            'port': FieldType('int'),
            'turn_lease_enabled': FieldType('bool'),
            'version': FieldType('str'),
        },
    ),
    EventSpec(name='sidecar.dispatch_failed'),
    EventSpec(name='sidecar.exiting'),
    EventSpec(name='sidecar.fulfill_bound'),
    EventSpec(name='sidecar.fulfill_send_failed'),
    EventSpec(name='sidecar.inference_credentials_missing'),
    EventSpec(name='sidecar.initialized'),
    EventSpec(name='sidecar.outbox_begin_missing_user_message_id'),
    EventSpec(name='sidecar.outbox_delete_failed'),
    EventSpec(name='sidecar.outbox_finalize_missing_user_message_id'),
    EventSpec(name='sidecar.outbox_journal_missing_user_message_id'),
    EventSpec(name='sidecar.outbox_read_failed'),
    EventSpec(name='sidecar.outbox_read_recovered'),
    EventSpec(name='sidecar.outbox_read_retry'),
    EventSpec(
        name='sidecar.outbox_ready_overflow',
        description='outbox 已 READY 仍追加 execution 终态（pause 快照定格、终态不丢）',
    ),
    EventSpec(
        name='sidecar.outbox_ready_skip',
        description='outbox 已 READY，非 execution 终态的 journal append 被跳过',
    ),
    EventSpec(name='sidecar.outbox_replace_recovered'),
    EventSpec(name='sidecar.outbox_replace_retry'),
    EventSpec(name='sidecar.outbox_salvage_missing_user_message_id'),
    EventSpec(name='sidecar.outbox_salvage_refused_empty_dead_letter'),
    EventSpec(name='sidecar.outbox_write_failed'),
    EventSpec(name='sidecar.paused_claim_failed'),
    EventSpec(name='sidecar.paused_confirm_claim_failed'),
    EventSpec(name='sidecar.paused_delete_failed'),
    EventSpec(name='sidecar.paused_list_failed'),
    EventSpec(name='sidecar.paused_load_failed'),
    EventSpec(name='sidecar.paused_meter_stamp_failed'),
    EventSpec(name='sidecar.paused_rollback_claim_failed'),
    EventSpec(name='sidecar.paused_save_failed'),
    EventSpec(name='sidecar.paused_stale_claim_consumed'),
    EventSpec(name='sidecar.paused_stale_claim_recover_failed'),
    EventSpec(name='sidecar.paused_stale_claim_recovered'),
    EventSpec(name='sidecar.paused_stale_claim_unreadable'),
    EventSpec(name='sidecar.paused_stale_claims_recovered'),
    EventSpec(name='sidecar.ready'),
    EventSpec(name='sidecar.restore_turn_baseline_failed'),
    EventSpec(name='sidecar.resume_failed'),
    EventSpec(name='sidecar.resume_settlement_prewrite_failed'),
    EventSpec(name='sidecar.shutdown_kept_active'),
    EventSpec(name='sidecar.stdin_closed'),
    EventSpec(name='sidecar.turn_already_running'),
    EventSpec(
        name='sidecar.turn_cancel_requested',
        description=(
            '桌面 cancel RPC 到达 sidecar（solo blocking 无 coordination.user_stop_* 时的指纹）'
        ),
        fields={
            'coordination_cascaded': FieldType('bool'),
            'reason': FieldType('str'),
            'task_cancelled': FieldType('bool'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sidecar.turn_cancelled',
        description=(
            '本地回合 CancelledError salvage；reason=cancelled_without_rpc 表示非 RPC cancel'
        ),
        fields={
            'reason': FieldType('str'),
            'salvaged': FieldType('bool'),
            'turn_id': FieldType('str'),
        },
    ),
    EventSpec(name='sidecar.turn_failed'),
    EventSpec(name='sidecar.turn_files_diff_failed'),
    EventSpec(
        name='sidecar.warm_account_rules_memory',
        description='静默暖账户 rules/memory 进 prepare 快照缓存（warmAccountRulesMemory）',
        fields={
            'degraded': FieldType('bool'),
            'folder_id': FieldType('str'),
            'memory_file_count': FieldType('int'),
            'topic_count': FieldType('int'),
            'ttl_seconds': FieldType('float'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sidecar.warm_account_rules_memory_failed',
        description='warmAccountRulesMemory 拉取失败',
        fields={
            'error': FieldType('str'),
            'folder_id': FieldType('str'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='sidecar.warm_llm_http',
        description='输入框首次聚焦后握手 LLM 出站连接（GET /models，不发补全）',
        fields={
            'ok': FieldType('bool'),
        },
    ),
    EventSpec(
        name='sidecar.warm_llm_http_failed',
        description='warmLlmHttp 握手任务意外失败',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='sidecar.warm_mcp_discover',
        description='静默暖 MCP 列表进进程缓存（warmMcpDiscover RPC seed）',
        fields={
            'degraded': FieldType('bool'),
            'failed_servers': FieldType('int'),
            'ready_servers': FieldType('int'),
            'tool_count': FieldType('int'),
            'ttl_seconds': FieldType('float'),
            'user_id': FieldType('str'),
        },
    ),
    EventSpec(
        name='stream_state.retention_failed',
        description='流式在飞快照 TTL 扫表整轮失败',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(
        name='stream_state.retention_swept',
        description='流式在飞快照超保留期扫表删除的行数（对齐 paused_turns 7 天）',
        fields={
            'deleted': FieldType('int'),
        },
    ),
    EventSpec(name='suspension.ceo_continue_lock_claim_failed'),
    EventSpec(name='suspension.ceo_continue_lock_claimed'),
    EventSpec(name='suspension.ceo_continue_lock_peek_failed'),
    EventSpec(name='suspension.ceo_continue_lock_save_failed'),
    EventSpec(name='suspension.ceo_continue_lock_saved'),
    EventSpec(name='suspension.ceo_continue_usage_peek_failed'),
    EventSpec(name='suspension.claim_failed'),
    EventSpec(name='suspension.claim_hydrate_failed'),
    EventSpec(name='suspension.claim_journal_align_failed'),
    EventSpec(name='suspension.claim_journal_degraded'),
    EventSpec(name='suspension.delete_failed'),
    EventSpec(name='suspension.list_failed'),
    EventSpec(name='suspension.load_failed'),
    EventSpec(name='suspension.no_transcript'),
    EventSpec(name='suspension.pause_latch_write_failed'),
    EventSpec(name='suspension.persist_failed'),
    EventSpec(name='suspension.restore_failed'),
    EventSpec(name='suspension.retention_swept'),
    EventSpec(name='suspension.saver_failed'),
    EventSpec(name='suspension.turn_paused_capture_failed'),
    EventSpec(name='title.timeout'),
    EventSpec(
        name='tool.args_parse_failed',
        fields={
            'args_preview': FieldType('str'),
            'msg': FieldType('str'),
            'parse_class': FieldType('str'),
            'pos': FieldType('int'),
        },
    ),
    EventSpec(
        name='tool.args_salvaged',
        description='参数 JSON 结构修复成功（完整值后的尾部多余字符被丢掉）',
        fields={
            'args_preview': FieldType('str'),
        },
    ),
    EventSpec(name='tool.delegate_arguments_unwrapped'),
    EventSpec(
        name='tool.execute_end',
        description='工具执行结束（status/duration_ms；error 时带 reason；URL 工具带 url/host）',
        fields={
            'command_preview': FieldType('str'),
            'cwd_preview': FieldType('str'),
            'duration_ms': FieldType('int'),
            'host': FieldType('str'),
            'reason': FieldType('str'),
            'status': FieldType('str'),
            'subcommand': FieldType('str'),
            'tool': FieldType('str'),
            'url': FieldType('str'),
        },
    ),
    EventSpec(
        name='tool.execute_start',
        description='工具开始执行（web_fetch 带 url/host）',
        fields={
            'host': FieldType('str'),
            'tool': FieldType('str'),
            'url': FieldType('str'),
        },
    ),
    EventSpec(name='tool.multi_terminal'),
    EventSpec(name='tool.name_protocol_sanitized'),
    EventSpec(name='tool.web_fetch_cache_hit'),
    EventSpec(
        name='tool.web_fetch_error',
        description='web_fetch 抓取失败（url/host/error）',
        fields={
            'error': FieldType('str'),
            'host': FieldType('str'),
            'url': FieldType('str'),
        },
    ),
    EventSpec(name='tool.web_fetch_github_api_fallback'),
    EventSpec(name='tool.web_fetch_novel_domain'),
    EventSpec(
        name='tool.web_search',
        fields={
            'hosts': FieldType('list'),
            'query': FieldType('str'),
        },
    ),
    EventSpec(name='tool.web_search_cache_hit'),
    EventSpec(name='tool.web_search_empty'),
    EventSpec(name='tool.web_search_error'),
    EventSpec(name='tool.web_search_negative_cache_hit'),
    EventSpec(name='tool.web_search_query_adjusted'),
    EventSpec(name='tool.web_search_query_rejected'),
    EventSpec(name='tool.web_search_retry'),
    EventSpec(name='turn.baseline_snapshot'),
    EventSpec(name='turn.baseline_snapshot_failed'),
    EventSpec(name='turn.baseline_snapshot_id_persist_failed'),
    EventSpec(name='turn.interrupt_close_failed'),
    EventSpec(name='turn.interrupt_closed'),
    EventSpec(name='turn.local_baseline_failed'),
    EventSpec(name='turn.local_baseline_prune_failed'),
    EventSpec(name='turn.local_baseline_pruned'),
    EventSpec(name='turn.local_baseline_skipped'),
    EventSpec(name='turn.local_baseline_snapshot'),
    EventSpec(name='turn.prior_running_list_failed'),
    EventSpec(name='turn.prior_running_settle_failed'),
    EventSpec(name='turn.prior_running_settled'),
    EventSpec(name='turn_lease.acquire_failed'),
    EventSpec(name='turn_lease.boot_sweep_failed'),
    EventSpec(name='turn_lease.heartbeat_failed'),
    EventSpec(name='turn_lease.orphan_failed'),
    EventSpec(name='turn_lease.orphan_miss'),
    EventSpec(name='turn_lease.orphaned'),
    EventSpec(name='turn_lease.ownership_lost'),
    EventSpec(name='turn_lease.release_failed'),
    EventSpec(name='turn_lease.sweep_recover'),
    EventSpec(name='turn_lease.sweep_salvage_failed'),
    EventSpec(name='turn_lease.sweep_salvage_interrupted'),
    EventSpec(name='turn_lease.sweep_skip_inflight'),
    EventSpec(name='turn_lease.sweep_skip_local'),
    EventSpec(name='turn_lease.sweep_skip_paused'),
    EventSpec(name='turn_lease.sweep_skip_terminal'),
    EventSpec(name='turn_lease.sweep_started'),
    EventSpec(name='turn_paused.citations_failed'),
    EventSpec(name='turn_paused.controller_export_failed'),
    EventSpec(name='turn_paused.controller_read_failed'),
    EventSpec(name='turn_paused.evidence_ledger_failed'),
    EventSpec(name='turn_paused.mirror_read_failed'),
    EventSpec(name='turn_paused.process_flush_failed'),
    EventSpec(name='turn_paused.process_marker_failed'),
    EventSpec(name='turn_paused.streamed_content_failed'),
    EventSpec(name='turn_paused.streamed_reasoning_failed'),
    EventSpec(name='turn_queue.cancelled'),
    EventSpec(name='turn_queue.cleared'),
    EventSpec(name='turn_queue.drain_block_check_failed'),
    EventSpec(name='turn_queue.durable_write_failed'),
    EventSpec(name='turn_queue.edited'),
    EventSpec(name='turn_queue.enqueued'),
    EventSpec(name='turn_queue.enqueued_no_live_sink'),
    EventSpec(name='turn_queue.reordered'),
    EventSpec(name='turn_queue.restore_failed'),
    EventSpec(name='turn_queue.restored'),
    EventSpec(name='turn_queue.start_failed'),
    EventSpec(name='turn_queue.starting'),
    EventSpec(name='turn_run.activity_done_failed'),
    EventSpec(name='turn_run.activity_running_failed'),
    EventSpec(name='turn_run.conversation_publish_failed'),
    EventSpec(name='turn_run.drain'),
    EventSpec(name='turn_run.overlap'),
    EventSpec(name='turn_run.queue_drain_failed'),
    EventSpec(name='turn_run.shutdown_force_release'),
    EventSpec(name='turn_run.shutdown_salvage'),
    EventSpec(name='turn_run.stop'),
    EventSpec(name='turn_steer.accepting_begin'),
    EventSpec(name='turn_steer.accepting_end'),
    EventSpec(name='turn_steer.accepting_end_leftovers'),
    EventSpec(name='turn_steer.discarded_on_user_stop'),
    EventSpec(name='turn_steer.drained'),
    EventSpec(name='turn_steer.enqueued'),
    EventSpec(name='turn_steer.promote_enqueue_failed'),
    EventSpec(name='turn_steer.promoted_to_queue'),
    EventSpec(name='turn_steer.promoted_to_queue_no_sink'),
    EventSpec(name='turn_steer.stale_cleared'),
    EventSpec(name='turn_teardown.cancel_absorbed'),
    EventSpec(name='turn_teardown.step_failed'),
    EventSpec(
        name='url_cache.conversation_evicted',
        description=(
            '空闲 TTL 清掉另一会话的 URL 缓存；victim 记 evicted_conversation_id，不写 canonical co'
            'nversation_id（本行发生在驱逐方请求的 contextvars 里）'
        ),
        fields={
            'evicted_conversation_id': FieldType('str'),
        },
    ),
    EventSpec(name='working_set.fold_traces_failed'),
    EventSpec(name='working_set.load_failed'),
    EventSpec(
        name='workspace.atomic_replace_recovered',
        description='工作区原子写 os.replace 在短暂占用后成功（WinError 5/32 重试）',
        fields={
            'attempts': FieldType('int'),
            'target': FieldType('str'),
        },
    ),
    EventSpec(
        name='workspace.atomic_replace_retry',
        description='工作区原子写 os.replace 遇到短暂占用，按退避重试',
        fields={
            'attempt': FieldType('int'),
            'error': FieldType('str'),
            'max_attempts': FieldType('int'),
            'target': FieldType('str'),
        },
    ),
    EventSpec(
        name='workspace.atomic_write_inplace_fallback',
        description='工作区原子写 replace 重试耗尽后降级原地 write_bytes（与 write 同档）',
        fields={
            'error': FieldType('str'),
            'target': FieldType('str'),
        },
    ),
    EventSpec(name='workspace.auto_desk_bind_failed'),
    EventSpec(name='workspace.auto_desk_folder_id_lookup_failed'),
    EventSpec(name='workspace.auto_desk_pointer_clear_failed'),
    EventSpec(name='workspace.cloud_tree_migrated'),
    EventSpec(name='workspace.exec_languages_probe_failed'),
    EventSpec(name='workspace.internal_zone_clear_skipped'),
    EventSpec(name='workspace.op_timeout'),
    EventSpec(
        name='workspace.system_snapshot_prune_failed',
        fields={
            'error': FieldType('str'),
        },
    ),
    EventSpec(name='workspace.target_folder_cloud_failed'),
    EventSpec(name='workspace.target_folder_db_unreachable'),
    EventSpec(name='workspace.vision_raster_failed'),
    EventSpec(name='workspace.vision_raster_spawn_failed'),
    EventSpec(name='workspaces.cloud_unreachable'),
    EventSpec(name='write.collision'),
    EventSpec(name='write.scope_rejected'),
    EventSpec(name='write.stale_overwrite_rejected'),
]

