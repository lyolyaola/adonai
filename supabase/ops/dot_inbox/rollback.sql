-- Stop bridge without deleting correspondence.
update app_private.dot_inbox set enabled=false;
revoke all on function app_private.dot_inbox_open(text),app_private.dot_inbox_pending(bigint),app_private.dot_inbox_reply(bigint,bigint,text) from service_role;
