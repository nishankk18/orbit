
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "access_grants": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"node_id": string,"perm": number,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"node_id": string,"perm"?: number,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"node_id"?: string,"perm"?: number,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "access_grants_node_id_fkey"
      columns: ["node_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "access_grants_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "access_grants_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_usage": {
                  Row: {
                    "day": string,"requests": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "day": string,"requests"?: number,"workspace_id": string
                  }
                  Update: {
                    "day"?: string,"requests"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_usage_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "ai_usage_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"attachments": {
                  Row: {
                    "comment_id": string | null,"created_at": string,"created_by": string | null,"field_id": string | null,"id": string,"list_id": string,"mime": string,"name": string,"size": number,"storage_path": string,"task_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"field_id"?: string | null,"id"?: string,"list_id": string,"mime"?: string,"name": string,"size"?: number,"storage_path": string,"task_id": string,"workspace_id": string
                  }
                  Update: {
                    "comment_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"field_id"?: string | null,"id"?: string,"list_id"?: string,"mime"?: string,"name"?: string,"size"?: number,"storage_path"?: string,"task_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "attachments_comment_id_fkey"
      columns: ["comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "attachments_field_id_fkey"
      columns: ["field_id"]
isOneToOne: false
      referencedRelation: "custom_fields"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "attachments_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "attachments_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "attachments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "attachments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"automation_due_fired": {
                  Row: {
                    "automation_id": string,"due_at": string,"task_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "automation_id": string,"due_at": string,"task_id": string
                  }
                  Update: {
                    "automation_id"?: string,"due_at"?: string,"task_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "automation_due_fired_automation_id_fkey"
      columns: ["automation_id"]
isOneToOne: false
      referencedRelation: "automations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automation_due_fired_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    }
                  ]
                },"automation_runs": {
                  Row: {
                    "automation_id": string,"created_at": string,"error": string | null,"id": number,"ok": boolean,"task_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "automation_id": string,"created_at"?: string,"error"?: string | null,"id"?: never,"ok": boolean,"task_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "automation_id"?: string,"created_at"?: string,"error"?: string | null,"id"?: never,"ok"?: boolean,"task_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "automation_runs_automation_id_fkey"
      columns: ["automation_id"]
isOneToOne: false
      referencedRelation: "automations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automation_runs_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automation_runs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "automation_runs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"automations": {
                  Row: {
                    "actions": NonNullable<Json>,"conditions": NonNullable<Json>,"created_at": string,"created_by": string | null,"enabled": boolean,"id": string,"last_run_at": string | null,"name": string,"run_count": number,"scope_node_id": string,"trigger": NonNullable<Json>,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actions": NonNullable<Json>,"conditions"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"enabled"?: boolean,"id"?: string,"last_run_at"?: string | null,"name": string,"run_count"?: number,"scope_node_id": string,"trigger": NonNullable<Json>,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "actions"?: NonNullable<Json>,"conditions"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"enabled"?: boolean,"id"?: string,"last_run_at"?: string | null,"name"?: string,"run_count"?: number,"scope_node_id"?: string,"trigger"?: NonNullable<Json>,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "automations_scope_node_id_fkey"
      columns: ["scope_node_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "automations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "automations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"checklist_items": {
                  Row: {
                    "assignee_id": string | null,"checklist_id": string,"created_at": string,"done": boolean,"id": string,"list_id": string,"rank": string,"task_id": string,"title": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"checklist_id": string,"created_at"?: string,"done"?: boolean,"id"?: string,"list_id": string,"rank"?: string,"task_id": string,"title"?: string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "assignee_id"?: string | null,"checklist_id"?: string,"created_at"?: string,"done"?: boolean,"id"?: string,"list_id"?: string,"rank"?: string,"task_id"?: string,"title"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklist_items_checklist_id_fkey"
      columns: ["checklist_id"]
isOneToOne: false
      referencedRelation: "checklists"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklist_items_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklist_items_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklist_items_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "checklist_items_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"checklists": {
                  Row: {
                    "created_at": string,"id": string,"list_id": string,"name": string,"rank": string,"task_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"list_id": string,"name"?: string,"rank"?: string,"task_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"list_id"?: string,"name"?: string,"rank"?: string,"task_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "checklists_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklists_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "checklists_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "checklists_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"comment_reactions": {
                  Row: {
                    "comment_id": string,"created_at": string,"emoji": string,"list_id": string,"task_id": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "comment_id": string,"created_at"?: string,"emoji": string,"list_id": string,"task_id": string,"user_id"?: string,"workspace_id": string
                  }
                  Update: {
                    "comment_id"?: string,"created_at"?: string,"emoji"?: string,"list_id"?: string,"task_id"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "comment_reactions_comment_id_fkey"
      columns: ["comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comment_reactions_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comment_reactions_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comment_reactions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "comment_reactions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"comments": {
                  Row: {
                    "assignee_id": string | null,"automation_id": string | null,"body": NonNullable<Json>,"body_text": string,"created_at": string,"created_by": string | null,"deleted_at": string | null,"edited_at": string | null,"id": string,"list_id": string,"mentions": (string)[],"parent_id": string | null,"resolved_at": string | null,"resolved_by": string | null,"task_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"automation_id"?: string | null,"body": NonNullable<Json>,"body_text"?: string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"edited_at"?: string | null,"id"?: string,"list_id": string,"mentions"?: (string)[],"parent_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"task_id": string,"workspace_id": string
                  }
                  Update: {
                    "assignee_id"?: string | null,"automation_id"?: string | null,"body"?: NonNullable<Json>,"body_text"?: string,"created_at"?: string,"created_by"?: string | null,"deleted_at"?: string | null,"edited_at"?: string | null,"id"?: string,"list_id"?: string,"mentions"?: (string)[],"parent_id"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"task_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "comments_automation_id_fkey"
      columns: ["automation_id"]
isOneToOne: false
      referencedRelation: "automations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "comments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "comments_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"custom_fields": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"created_by": string | null,"description": string,"id": string,"name": string,"rank": string,"scope_id": string | null,"type": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name": string,"rank"?: string,"scope_id"?: string | null,"type": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"name"?: string,"rank"?: string,"scope_id"?: string | null,"type"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "custom_fields_scope_id_fkey"
      columns: ["scope_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "custom_fields_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "custom_fields_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"doc_pages": {
                  Row: {
                    "content": NonNullable<Json>,"content_text": string,"created_at": string,"deleted_at": string | null,"id": string,"node_id": string,"parent_page_id": string | null,"rank": string,"search": unknown,"title": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "content"?: NonNullable<Json>,"content_text"?: string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"node_id": string,"parent_page_id"?: string | null,"rank"?: string,"search"?: never,"title"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "content"?: NonNullable<Json>,"content_text"?: string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"node_id"?: string,"parent_page_id"?: string | null,"rank"?: string,"search"?: never,"title"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "doc_pages_node_id_fkey"
      columns: ["node_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doc_pages_parent_page_id_fkey"
      columns: ["parent_page_id"]
isOneToOne: false
      referencedRelation: "doc_pages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "doc_pages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "doc_pages_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"events": {
                  Row: {
                    "actor_id": string | null,"batch_id": string | null,"changes": NonNullable<Json>,"created_at": string,"entity_id": string,"entity_type": string,"id": number,"list_id": string | null,"task_id": string | null,"verb": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"batch_id"?: string | null,"changes"?: NonNullable<Json>,"created_at"?: string,"entity_id": string,"entity_type": string,"id"?: never,"list_id"?: string | null,"task_id"?: string | null,"verb": string,"workspace_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"batch_id"?: string | null,"changes"?: NonNullable<Json>,"created_at"?: string,"entity_id"?: string,"entity_type"?: string,"id"?: never,"list_id"?: string | null,"task_id"?: string | null,"verb"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "events_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"favorites": {
                  Row: {
                    "created_at": string,"id": string,"rank": string,"target_id": string,"target_type": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"rank"?: string,"target_id": string,"target_type": string,"user_id"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"rank"?: string,"target_id"?: string,"target_type"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "favorites_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "favorites_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"form_submissions": {
                  Row: {
                    "created_at": string,"form_id": string,"id": number,"task_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"form_id": string,"id"?: never,"task_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"form_id"?: string,"id"?: never,"task_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "form_submissions_form_id_fkey"
      columns: ["form_id"]
isOneToOne: false
      referencedRelation: "forms"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "form_submissions_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    }
                  ]
                },"forms": {
                  Row: {
                    "created_at": string,"created_by": string | null,"default_assignee": string | null,"default_status": string | null,"description": string,"enabled": boolean,"fields": NonNullable<Json>,"id": string,"list_id": string,"name": string,"public_token": string,"submit_message": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"default_assignee"?: string | null,"default_status"?: string | null,"description"?: string,"enabled"?: boolean,"fields"?: NonNullable<Json>,"id"?: string,"list_id": string,"name": string,"public_token"?: string,"submit_message"?: string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"default_assignee"?: string | null,"default_status"?: string | null,"description"?: string,"enabled"?: boolean,"fields"?: NonNullable<Json>,"id"?: string,"list_id"?: string,"name"?: string,"public_token"?: string,"submit_message"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "forms_default_status_fkey"
      columns: ["default_status"]
isOneToOne: false
      referencedRelation: "statuses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "forms_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "forms_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "forms_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"invites": {
                  Row: {
                    "accepted_at": string | null,"accepted_by": string | null,"created_at": string,"email": string,"expires_at": string,"grants": NonNullable<Json>,"id": string,"invited_by": string | null,"role": Database["public"]['Enums']["workspace_role"],"token_hash": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email": string,"expires_at"?: string,"grants"?: NonNullable<Json>,"id"?: string,"invited_by"?: string | null,"role"?: Database["public"]['Enums']["workspace_role"],"token_hash": string,"workspace_id": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"accepted_by"?: string | null,"created_at"?: string,"email"?: string,"expires_at"?: string,"grants"?: NonNullable<Json>,"id"?: string,"invited_by"?: string | null,"role"?: Database["public"]['Enums']["workspace_role"],"token_hash"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "invites_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "invites_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"list_groups": {
                  Row: {
                    "color": string,"created_at": string,"id": string,"list_id": string,"name": string,"rank": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string,"created_at"?: string,"id"?: string,"list_id": string,"name": string,"rank"?: string,"workspace_id": string
                  }
                  Update: {
                    "color"?: string,"created_at"?: string,"id"?: string,"list_id"?: string,"name"?: string,"rank"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "list_groups_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "list_groups_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "list_groups_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"nodes": {
                  Row: {
                    "ancestor_ids": (string)[],"archived_at": string | null,"color": string | null,"created_at": string,"created_by": string | null,"delete_batch": string | null,"deleted_at": string | null,"deleted_by": string | null,"description": string,"icon": string | null,"id": string,"is_private": boolean,"kind": Database["public"]['Enums']["node_kind"],"name": string,"parent_id": string | null,"private_path": (string)[],"rank": string,"settings": NonNullable<Json>,"updated_at": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ancestor_ids"?: (string)[],"archived_at"?: string | null,"color"?: string | null,"created_at"?: string,"created_by"?: string | null,"delete_batch"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: string,"icon"?: string | null,"id"?: string,"is_private"?: boolean,"kind": Database["public"]['Enums']["node_kind"],"name": string,"parent_id"?: string | null,"private_path"?: (string)[],"rank"?: string,"settings"?: NonNullable<Json>,"updated_at"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "ancestor_ids"?: (string)[],"archived_at"?: string | null,"color"?: string | null,"created_at"?: string,"created_by"?: string | null,"delete_batch"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: string,"icon"?: string | null,"id"?: string,"is_private"?: boolean,"kind"?: Database["public"]['Enums']["node_kind"],"name"?: string,"parent_id"?: string | null,"private_path"?: (string)[],"rank"?: string,"settings"?: NonNullable<Json>,"updated_at"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "nodes_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "nodes_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "nodes_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_prefs": {
                  Row: {
                    "digest": boolean,"email_mentions": boolean,"muted_node_ids": (string)[],"muted_task_ids": (string)[],"types": NonNullable<Json>,"updated_at": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "digest"?: boolean,"email_mentions"?: boolean,"muted_node_ids"?: (string)[],"muted_task_ids"?: (string)[],"types"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"workspace_id": string
                  }
                  Update: {
                    "digest"?: boolean,"email_mentions"?: boolean,"muted_node_ids"?: (string)[],"muted_task_ids"?: (string)[],"types"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_prefs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "notification_prefs_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "actor_id": string | null,"cleared_at": string | null,"comment_id": string | null,"created_at": string,"data": NonNullable<Json>,"event_id": number | null,"id": number,"kind": string,"read_at": string | null,"snoozed_until": string | null,"task_id": string | null,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"cleared_at"?: string | null,"comment_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"event_id"?: number | null,"id"?: never,"kind": string,"read_at"?: string | null,"snoozed_until"?: string | null,"task_id"?: string | null,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_id"?: string | null,"cleared_at"?: string | null,"comment_id"?: string | null,"created_at"?: string,"data"?: NonNullable<Json>,"event_id"?: number | null,"id"?: never,"kind"?: string,"read_at"?: string | null,"snoozed_until"?: string | null,"task_id"?: string | null,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_comment_id_fkey"
      columns: ["comment_id"]
isOneToOne: false
      referencedRelation: "comments"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_event_id_fkey"
      columns: ["event_id"]
isOneToOne: false
      referencedRelation: "events"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "notifications_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"plans": {
                  Row: {
                    "id": string,"member_limit": number | null,"name": string,"rank": number,"seat_price_cents": number
                  }
                  ComputedFields: never
                  Insert: {
                    "id": string,"member_limit"?: number | null,"name": string,"rank": number,"seat_price_cents": number
                  }
                  Update: {
                    "id"?: string,"member_limit"?: number | null,"name"?: string,"rank"?: number,"seat_price_cents"?: number
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"color": string,"created_at": string,"display_name": string,"email": string | null,"id": string,"timezone": string,"updated_at": string,"week_start": number
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"color"?: string,"created_at"?: string,"display_name"?: string,"email"?: string | null,"id": string,"timezone"?: string,"updated_at"?: string,"week_start"?: number
                  }
                  Update: {
                    "avatar_url"?: string | null,"color"?: string,"created_at"?: string,"display_name"?: string,"email"?: string | null,"id"?: string,"timezone"?: string,"updated_at"?: string,"week_start"?: number
                  }
                  Relationships: [
                    
                  ]
                },"share_links": {
                  Row: {
                    "created_at": string,"created_by": string | null,"expires_at": string | null,"id": string,"node_id": string,"revoked_at": string | null,"show_comments": boolean,"token_hash": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"expires_at"?: string | null,"id"?: string,"node_id": string,"revoked_at"?: string | null,"show_comments"?: boolean,"token_hash": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"expires_at"?: string | null,"id"?: string,"node_id"?: string,"revoked_at"?: string | null,"show_comments"?: boolean,"token_hash"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "share_links_node_id_fkey"
      columns: ["node_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "share_links_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "share_links_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"statuses": {
                  Row: {
                    "category": Database["public"]['Enums']["status_category"],"color": string,"created_at": string,"id": string,"name": string,"rank": string,"scope_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category"?: Database["public"]['Enums']["status_category"],"color"?: string,"created_at"?: string,"id"?: string,"name": string,"rank"?: string,"scope_id": string,"workspace_id": string
                  }
                  Update: {
                    "category"?: Database["public"]['Enums']["status_category"],"color"?: string,"created_at"?: string,"id"?: string,"name"?: string,"rank"?: string,"scope_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "statuses_scope_id_fkey"
      columns: ["scope_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "statuses_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "statuses_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"subscriptions": {
                  Row: {
                    "cancel_at_period_end": boolean,"created_at": string,"current_period_end": string | null,"plan": string,"polar_customer_id": string | null,"polar_subscription_id": string,"seats": number | null,"source_updated_at": string | null,"status": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cancel_at_period_end"?: boolean,"created_at"?: string,"current_period_end"?: string | null,"plan": string,"polar_customer_id"?: string | null,"polar_subscription_id": string,"seats"?: number | null,"source_updated_at"?: string | null,"status": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "cancel_at_period_end"?: boolean,"created_at"?: string,"current_period_end"?: string | null,"plan"?: string,"polar_customer_id"?: string | null,"polar_subscription_id"?: string,"seats"?: number | null,"source_updated_at"?: string | null,"status"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "subscriptions_plan_fkey"
      columns: ["plan"]
isOneToOne: false
      referencedRelation: "plans"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "subscriptions_plan_fkey"
      columns: ["plan"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["plan"]
    },{
      foreignKeyName: "subscriptions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "subscriptions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"tags": {
                  Row: {
                    "color": string,"created_at": string,"id": string,"name": string,"space_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string,"created_at"?: string,"id"?: string,"name": string,"space_id": string,"workspace_id": string
                  }
                  Update: {
                    "color"?: string,"created_at"?: string,"id"?: string,"name"?: string,"space_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tags_space_id_fkey"
      columns: ["space_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tags_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "tags_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"task_approvals": {
                  Row: {
                    "decided_at": string | null,"note": string,"requested_at": string,"requested_by": string | null,"state": Database["public"]['Enums']["approval_state"],"task_id": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "decided_at"?: string | null,"note"?: string,"requested_at"?: string,"requested_by"?: string | null,"state"?: Database["public"]['Enums']["approval_state"],"task_id": string,"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "decided_at"?: string | null,"note"?: string,"requested_at"?: string,"requested_by"?: string | null,"state"?: Database["public"]['Enums']["approval_state"],"task_id"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "task_approvals_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_approvals_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "task_approvals_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"task_relations": {
                  Row: {
                    "created_at": string,"created_by": string | null,"from_list_id": string,"from_task_id": string,"id": string,"kind": string,"to_list_id": string,"to_task_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"from_list_id": string,"from_task_id": string,"id"?: string,"kind": string,"to_list_id": string,"to_task_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"from_list_id"?: string,"from_task_id"?: string,"id"?: string,"kind"?: string,"to_list_id"?: string,"to_task_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "task_relations_from_list_id_fkey"
      columns: ["from_list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_relations_from_task_id_fkey"
      columns: ["from_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_relations_to_list_id_fkey"
      columns: ["to_list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_relations_to_task_id_fkey"
      columns: ["to_task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "task_relations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "task_relations_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"tasks": {
                  Row: {
                    "archived_at": string | null,"assignee_ids": (string)[],"attachment_count": number,"checklist_done": number,"checklist_total": number,"comment_count": number,"completed_at": string | null,"created_at": string,"created_by": string | null,"custom": NonNullable<Json>,"delete_batch": string | null,"deleted_at": string | null,"deleted_by": string | null,"description": Json | null,"description_text": string,"due_all_day": boolean,"due_at": string | null,"estimate_min": number | null,"group_id": string | null,"has_description": boolean | null,"id": string,"list_id": string,"number": number,"parent_id": string | null,"points": number | null,"priority": number,"rank": string,"recurrence": Json | null,"search": unknown,"start_all_day": boolean,"start_at": string | null,"status_category": Database["public"]['Enums']["status_category"],"status_id": string | null,"tag_ids": (string)[],"time_tracked_min": number,"title": string,"updated_at": string,"version": number,"watcher_ids": (string)[],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"assignee_ids"?: (string)[],"attachment_count"?: number,"checklist_done"?: number,"checklist_total"?: number,"comment_count"?: number,"completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"custom"?: NonNullable<Json>,"delete_batch"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: Json | null,"description_text"?: string,"due_all_day"?: boolean,"due_at"?: string | null,"estimate_min"?: number | null,"group_id"?: string | null,"has_description"?: never,"id"?: string,"list_id": string,"number"?: number,"parent_id"?: string | null,"points"?: number | null,"priority"?: number,"rank"?: string,"recurrence"?: Json | null,"search"?: never,"start_all_day"?: boolean,"start_at"?: string | null,"status_category"?: Database["public"]['Enums']["status_category"],"status_id"?: string | null,"tag_ids"?: (string)[],"time_tracked_min"?: number,"title"?: string,"updated_at"?: string,"version"?: number,"watcher_ids"?: (string)[],"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"assignee_ids"?: (string)[],"attachment_count"?: number,"checklist_done"?: number,"checklist_total"?: number,"comment_count"?: number,"completed_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"custom"?: NonNullable<Json>,"delete_batch"?: string | null,"deleted_at"?: string | null,"deleted_by"?: string | null,"description"?: Json | null,"description_text"?: string,"due_all_day"?: boolean,"due_at"?: string | null,"estimate_min"?: number | null,"group_id"?: string | null,"has_description"?: never,"id"?: string,"list_id"?: string,"number"?: number,"parent_id"?: string | null,"points"?: number | null,"priority"?: number,"rank"?: string,"recurrence"?: Json | null,"search"?: never,"start_all_day"?: boolean,"start_at"?: string | null,"status_category"?: Database["public"]['Enums']["status_category"],"status_id"?: string | null,"tag_ids"?: (string)[],"time_tracked_min"?: number,"title"?: string,"updated_at"?: string,"version"?: number,"watcher_ids"?: (string)[],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tasks_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "list_groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tasks_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tasks_parent_id_fkey"
      columns: ["parent_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tasks_status_id_fkey"
      columns: ["status_id"]
isOneToOne: false
      referencedRelation: "statuses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "tasks_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "tasks_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"templates": {
                  Row: {
                    "created_at": string,"created_by": string | null,"description": string,"id": string,"kind": string,"name": string,"payload": NonNullable<Json>,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"kind": string,"name": string,"payload": NonNullable<Json>,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"kind"?: string,"name"?: string,"payload"?: NonNullable<Json>,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "templates_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "templates_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"time_entries": {
                  Row: {
                    "billable": boolean,"created_at": string,"ended_at": string | null,"id": string,"list_id": string,"minutes": number | null,"note": string,"started_at": string,"task_id": string,"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "billable"?: boolean,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"list_id": string,"minutes"?: never,"note"?: string,"started_at"?: string,"task_id": string,"user_id"?: string,"workspace_id": string
                  }
                  Update: {
                    "billable"?: boolean,"created_at"?: string,"ended_at"?: string | null,"id"?: string,"list_id"?: string,"minutes"?: never,"note"?: string,"started_at"?: string,"task_id"?: string,"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "time_entries_list_id_fkey"
      columns: ["list_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "time_entries_task_id_fkey"
      columns: ["task_id"]
isOneToOne: false
      referencedRelation: "tasks"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "time_entries_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "time_entries_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"views": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"id": string,"is_private": boolean,"name": string,"node_id": string | null,"owner_id": string | null,"rank": string,"scope": string,"type": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"is_private"?: boolean,"name": string,"node_id"?: string | null,"owner_id"?: string | null,"rank"?: string,"scope"?: string,"type": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"is_private"?: boolean,"name"?: string,"node_id"?: string | null,"owner_id"?: string | null,"rank"?: string,"scope"?: string,"type"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "views_node_id_fkey"
      columns: ["node_id"]
isOneToOne: false
      referencedRelation: "nodes"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "views_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "views_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_deletions": {
                  Row: {
                    "deleted_at": string,"deleted_by": string | null,"members": NonNullable<Json>,"name": string,"purge_after": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "deleted_at"?: string,"deleted_by"?: string | null,"members"?: NonNullable<Json>,"name": string,"purge_after"?: string,"workspace_id": string
                  }
                  Update: {
                    "deleted_at"?: string,"deleted_by"?: string | null,"members"?: NonNullable<Json>,"name"?: string,"purge_after"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_deletions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "workspace_deletions_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: true
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspace_members": {
                  Row: {
                    "capacity": NonNullable<Json>,"invited_by": string | null,"joined_at": string,"role": Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capacity"?: NonNullable<Json>,"invited_by"?: string | null,"joined_at"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "capacity"?: NonNullable<Json>,"invited_by"?: string | null,"joined_at"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspace_entitlements"
      referencedColumns: ["workspace_id"]
    },{
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "color": string,"created_at": string,"created_by": string | null,"id": string,"logo_url": string | null,"name": string,"plan": string,"settings": NonNullable<Json>,"slug": string,"task_prefix": string,"task_seq": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "color"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"logo_url"?: string | null,"name": string,"plan"?: string,"settings"?: NonNullable<Json>,"slug": string,"task_prefix"?: string,"task_seq"?: number,"updated_at"?: string
                  }
                  Update: {
                    "color"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"logo_url"?: string | null,"name"?: string,"plan"?: string,"settings"?: NonNullable<Json>,"slug"?: string,"task_prefix"?: string,"task_seq"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "workspace_entitlements": {
                  Row: {
                    "ai_included": boolean | null,"automations_included": boolean | null,"cancel_at_period_end": boolean | null,"current_period_end": string | null,"guests": number | null,"member_limit": number | null,"pending_seat_invites": number | null,"plan": string | null,"plan_name": string | null,"seat_price_cents": number | null,"seats_used": number | null,"subscription_status": string | null,"workspace_id": string | null
                  }
                  ComputedFields: never
                  Relationships: [
                    
                  ]
                }
          }
          Functions: {
            "accept_invite":
{ Args: { "p_token": string }; Returns: Json
                           },
"account_deletion_check":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"billing_apply_subscription":
{ Args: { "p_cancel_at_period_end": boolean,"p_customer_id": string,"p_modified_at": string,"p_period_end": string,"p_plan": string,"p_seats": number,"p_status": string,"p_subscription_id": string,"p_workspace": string }; Returns: boolean
                           },
"create_invite":
{ Args: { "p_email": string,"p_grants"?: Json,"p_role"?: Database["public"]['Enums']["workspace_role"],"p_workspace": string }; Returns: Json
                           },
"create_share_link":
{ Args: { "p_expires_at"?: string,"p_node": string,"p_show_comments"?: boolean }; Returns: Json
                           },
"create_workspace":
{ Args: { "p_name": string }; Returns: Json
                           },
"decide_approval":
{ Args: { "p_note"?: string,"p_state": Database["public"]['Enums']["approval_state"],"p_task": string }; Returns: undefined
                           },
"delete_workspace":
{ Args: { "p_confirm_name": string,"p_workspace": string }; Returns: undefined
                           },
"digest_batch":
{ Args: { "p_key": string,"p_limit"?: number }; Returns: Json
                           },
"digest_unsubscribe":
{ Args: { "p_token": string }; Returns: boolean
                           },
"export_workspace":
{ Args: { "p_workspace": string }; Returns: Json
                           },
"instantiate_template":
{ Args: { "p_name"?: string,"p_parent": string,"p_payload"?: Json,"p_private"?: boolean,"p_rank"?: string,"p_template"?: string,"p_today"?: string,"p_workspace": string }; Returns: string
                           },
"invite_preview":
{ Args: { "p_token": string }; Returns: Json
                           },
"prepare_account_deletion":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"public_form":
{ Args: { "p_token": string }; Returns: Json
                           },
"public_share":
{ Args: { "p_token": string }; Returns: Json
                           },
"purge_batch":
{ Args: { "p_batch": string }; Returns: undefined
                           },
"remove_approval":
{ Args: { "p_task": string,"p_user": string }; Returns: undefined
                           },
"remove_member":
{ Args: { "p_user": string,"p_workspace": string }; Returns: undefined
                           },
"request_approval":
{ Args: { "p_task": string,"p_users": (string)[] }; Returns: undefined
                           },
"restore_batch":
{ Args: { "p_batch": string }; Returns: undefined
                           },
"save_template":
{ Args: { "p_description"?: string,"p_keep_assignees"?: boolean,"p_name": string,"p_node": string,"p_today"?: string }; Returns: string
                           },
"search_docs":
{ Args: { "p_limit"?: number,"p_query": string,"p_workspace": string }; Returns: {
              "node_id": string,"page_id": string,"score": number,"snippet": string,"title": string
            }[]
                           },
"search_workspace":
{ Args: { "p_limit"?: number,"p_query": string,"p_workspace": string }; Returns: {
              "id": string,"kind": string,"list_id": string,"number": number,"parent_id": string,"score": number,"snippet": string,"status_id": string,"title": string
            }[]
                           },
"set_member_capacity":
{ Args: { "p_capacity": Json,"p_user": string,"p_workspace": string }; Returns: undefined
                           },
"set_member_role":
{ Args: { "p_role": Database["public"]['Enums']["workspace_role"],"p_user": string,"p_workspace": string }; Returns: undefined
                           },
"set_own_statuses":
{ Args: { "p_enabled": boolean,"p_node": string }; Returns: undefined
                           },
"set_watching":
{ Args: { "p_on": boolean,"p_task": string }; Returns: (string)[]
                           },
"slipped_task_ids":
{ Args: { "p_days"?: number,"p_list_ids": (string)[] }; Returns: string[]
                           },
"start_timer":
{ Args: { "p_task": string }; Returns: {
              "billable": boolean,
"created_at": string,
"ended_at": string | null,
"id": string,
"list_id": string,
"minutes": number | null,
"note": string,
"started_at": string,
"task_id": string,
"user_id": string,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "time_entries"
        isOneToOne: true
        isSetofReturn: false
      } },
"stop_timer":
{ Args: Record<PropertyKey, never>; Returns: {
              "billable": boolean,
"created_at": string,
"ended_at": string | null,
"id": string,
"list_id": string,
"minutes": number | null,
"note": string,
"started_at": string,
"task_id": string,
"user_id": string,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "time_entries"
        isOneToOne: true
        isSetofReturn: false
      } },
"submit_form":
{ Args: { "p_payload": Json,"p_token": string }; Returns: Json
                           },
"transfer_ownership":
{ Args: { "p_user": string,"p_workspace": string }; Returns: undefined
                           },
"trash_nodes":
{ Args: { "p_ids": (string)[] }; Returns: string
                           },
"trash_tasks":
{ Args: { "p_ids": (string)[] }; Returns: string
                           },
"update_tasks":
{ Args: { "p_batch"?: string,"p_ids": (string)[],"p_patch": Json }; Returns: {
              "archived_at": string | null,
"assignee_ids": (string)[],
"attachment_count": number,
"checklist_done": number,
"checklist_total": number,
"comment_count": number,
"completed_at": string | null,
"created_at": string,
"created_by": string | null,
"custom": NonNullable<Json>,
"delete_batch": string | null,
"deleted_at": string | null,
"deleted_by": string | null,
"description": Json | null,
"description_text": string,
"due_all_day": boolean,
"due_at": string | null,
"estimate_min": number | null,
"group_id": string | null,
"has_description": boolean | null,
"id": string,
"list_id": string,
"number": number,
"parent_id": string | null,
"points": number | null,
"priority": number,
"rank": string,
"recurrence": Json | null,
"search": unknown,
"start_all_day": boolean,
"start_at": string | null,
"status_category": Database["public"]['Enums']["status_category"],
"status_id": string | null,
"tag_ids": (string)[],
"time_tracked_min": number,
"title": string,
"updated_at": string,
"version": number,
"watcher_ids": (string)[],
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "tasks"
        isOneToOne: false
        isSetofReturn: true
      } },
"use_ai_credit":
{ Args: { "p_workspace": string }; Returns: number
                           }
          }
          Enums: {
            "approval_state": "pending"|"approved"|"changes_requested","node_kind": "space"|"folder"|"list"|"doc","status_category": "todo"|"active"|"done"|"closed","workspace_role": "owner"|"admin"|"member"|"guest"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "approval_state": ["pending", "approved", "changes_requested"],"node_kind": ["space", "folder", "list", "doc"],"status_category": ["todo", "active", "done", "closed"],"workspace_role": ["owner", "admin", "member", "guest"]
          }
        }
} as const
