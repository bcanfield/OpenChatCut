import type { Tool } from '@modelcontextprotocol/sdk/types.js';

export const MCP_CONTROL_TOOLS: Tool[] = [
  {
    name: 'openchatcut_status',
    description: 'Show connected OpenChatCut editors, this transport session binding, and capability status.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'list_projects',
    description: 'List OpenChatCut projects, newest first.',
    inputSchema: {
      type: 'object',
      properties: {
        includeDeleted: { type: 'boolean' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'create_project',
    description: 'Create an empty OpenChatCut project with one active timeline and one video track.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        compositionWidth: { type: 'number' },
        compositionHeight: { type: 'number' },
        fps: { type: 'number' },
        editorBaseUrl: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'target_project',
    description: 'Permanently bind this MCP transport to a live browser editor, or to an existing stored project through the offline fallback.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, editorBaseUrl: { type: 'string' } },
      required: ['projectId'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'manage_review_comments',
    description: [
      'Read, add, reply to and resolve the review comments pinned in the editor\'s Comments panel for the project this',
      'session is bound to. Needs no edit session and works with or without an open editor tab.',
      'action=list (default) returns every comment with id, text, createdAt, resolved, replies and its anchor',
      '{timelineId, frame, itemId?, assetId?, sourceFrame?, region?}; action=add adds a comment with text at frame of',
      'timelineId (a sequence id, such as read_project\'s activeTimelineId); action=reply adds text to commentId;',
      'action=resolve sets resolved (default true; false reopens) on commentId. commentId accepts a unique prefix.',
      'Every result carries reviewStatus, the project\'s verdict ({status: approved|needs-changes, updatedAt} or null',
      'for none yet); action=set_status sets it to status (approved, needs-changes, or none to clear).',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'reply', 'resolve', 'set_status'] },
        commentId: { type: 'string' },
        text: { type: 'string', description: 'Comment text (add) or reply text (reply).' },
        timelineId: { type: 'string', description: 'add: the sequence the comment is on.' },
        frame: { type: 'integer', minimum: 0, description: 'add: the frame of that sequence it is pinned to.' },
        resolved: { type: 'boolean', description: 'resolve: true (default) resolves, false reopens.' },
        status: { type: 'string', enum: ['approved', 'needs-changes', 'none'], description: 'set_status: the verdict; none clears it.' },
        projectId: { type: 'string' },
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'get_editor_url',
    description: 'Return the OpenChatCut editor URL for this session project or an explicitly named project.',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, editorBaseUrl: { type: 'string' } },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

export const MCP_CONTROL_TOOL_NAMES: Record<string, true> = Object.fromEntries(
  MCP_CONTROL_TOOLS.map((tool) => [tool.name, true]),
);
