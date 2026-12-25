use super::*;
use axum::extract::Query;
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct Thread {
    key: i32,
    before: Option<i32>,
}
impl Workspace {
    async fn participants(&mut self, key: i32) -> Result<Vec<i32>> {
        if key < 0 {
            return self.audience(key.checked_neg().ok_or(MISSING)?).await;
        }
        if key == self.me {
            return Err(MISSING);
        }
        sqlx::query("SELECT id FROM users WHERE id=$1 AND status='active'")
            .bind(key)
            .fetch_optional(&mut *self.tx)
            .await?
            .ok_or(MISSING)?;
        Ok(vec![self.me, key])
    }
}

pub(super) async fn load(mut w: Workspace, Query(t): Query<Thread>) -> Reply {
    let members = w.participants(t.key).await?;
    let viewers: Vec<_> = if t.key < 0 {
        w.live
            .online(Some(-t.key))
            .into_iter()
            .filter(|id| members.contains(id))
            .collect()
    } else {
        vec![]
    };
    let messages=sqlx::query_scalar::<_,Value>("SELECT json_build_object('id',id,'sender',sender,'body',body,'quote',quote,'sent',sent)
      FROM messages WHERE id<$3 AND (edition=-$2 OR (recipient=$1 AND sender=$2) OR (sender=$1 AND recipient=$2))
      ORDER BY id DESC LIMIT 50").bind(w.me).bind(t.key).bind(t.before.unwrap_or(i32::MAX)).fetch_all(&mut *w.tx).await?;
    Ok(Json(
        json!({"viewers":viewers,"messages":messages,"members":members}),
    ))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub(super) enum Action {
    Send {
        key: i32,
        operation: String,
        body: String,
        quote: String,
    },
    Seen {
        key: i32,
        id: i32,
    },
    Mute {
        key: i32,
        muted: bool,
    },
}
pub(super) async fn update(Write(mut w, action): Write<Action>) -> Reply {
    let me = w.me;
    let mut refresh = vec![me];
    match action {
        Action::Send {
            key,
            operation,
            body,
            quote,
        } => {
            refresh = w.participants(key).await?;
            if body.trim().is_empty()
                || body.len() > 8000
                || quote.len() > 2000
                || operation.len() > 80
                || operation.is_empty()
                || key > 0 && !quote.is_empty()
            {
                return Err(Error::bad("Check message and quote length."));
            }
            sqlx::query(
                "INSERT INTO messages(sender,recipient,edition,operation,body,quote)
            VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(sender,operation) DO NOTHING",
            )
            .bind(me)
            .bind((key > 0).then_some(key))
            .bind((key < 0).then_some(-key))
            .bind(operation)
            .bind(body)
            .bind(quote)
            .execute(&mut *w.tx)
            .await?;
        }
        Action::Seen { key, id } => {
            w.participants(key).await?;
            sqlx::query("INSERT INTO thread_state(member,thread,seen)
            SELECT $1,$2,id FROM messages WHERE id=$3 AND (edition=-$2 OR (recipient=$1 AND sender=$2) OR (sender=$1 AND recipient=$2))
            ON CONFLICT(member,thread) DO UPDATE SET seen=greatest(thread_state.seen,excluded.seen)")
            .bind(me).bind(key).bind(id).execute(&mut *w.tx).await?;
        }
        Action::Mute { key, muted } => {
            w.participants(key).await?;
            sqlx::query(
                "INSERT INTO thread_state(member,thread,muted) VALUES ($1,$2,$3)
            ON CONFLICT(member,thread) DO UPDATE SET muted=$3",
            )
            .bind(me)
            .bind(key)
            .bind(muted)
            .execute(&mut *w.tx)
            .await?;
        }
    }
    w.finish(&refresh, json!({})).await
}
