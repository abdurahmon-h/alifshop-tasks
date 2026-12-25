import { createContext, useContext } from 'react'

export const AppCtx = createContext(null)
export const useApp = () => useContext(AppCtx)

// Колонки задачи, которые грузим в списки и доски
export const TASK_FIELDS =
  'id,title,type_id,partner,category,description,models_count,new_category,priority,due_date,status,in_queue,postponed_until,reason,reason_comment,labels,team_id,created_by,created_at,updated_at,assigned_at,closed_at,legacy,legacy_assignee,order_no,contact,bin,request_to,request_by,request_state,request_comment,task_assignees(user_id),task_comments(count),task_checklist(done)'
