use crate::decoder::vocal_balance::{VocalSegment, MODEL_RATE};

use super::{InnerPlayer, PlayerState, Shared};

impl InnerPlayer {
    /// 根据标识查找就绪或交接中的下一曲，避免迟到的控制和分片影响新槽位
    /// @param id - 预载槽位标识
    /// @returns 对应音频队列、文件起点秒数和偏向继承开关
    fn prepared_vocals(&mut self, id: &str) -> Option<(&Shared, f64, &mut bool)> {
        if let Some(p) = self.preload.ready.as_mut().filter(|item| item.id == id) {
            return Some((&p.shared, p.start_position, &mut p.keep_vocal_balance));
        }
        let p = self.transition_dsp.as_mut().filter(|item| item.id == id)?;
        Some((&p.shared, p.start_position, &mut p.keep_vocal_balance))
    }

    /// 将用户选择的人声偏向应用到已提交的播放会话
    /// @param balance - 伴奏端为负一，人声端为正一
    pub fn set_vocal_balance(&mut self, balance: f32) {
        self.vocal_balance = balance;
        if let Some(shared) = &self.shared {
            shared.vocal_balance.set_target(balance);
            if balance == 0.0 && self.state == PlayerState::Paused {
                shared.vocal_balance.release_paused_lookahead();
            }
        }
        if let Some(next) = &self.preload.ready {
            if next.keep_vocal_balance {
                next.shared.vocal_balance.set_target(balance);
            }
        }
        if let Some(next) = &self.transition_dsp {
            if next.keep_vocal_balance {
                next.shared.vocal_balance.set_target(balance);
            }
        }
    }

    /// 仅更新指定下一曲的偏向，关闭继承时释放尚未使用的预读分片
    /// @param id - 备用槽位标识
    /// @param keep - 是否跟随当前曲目的偏向
    pub fn set_prepared_vocal_balance(&mut self, id: &str, keep: bool) {
        let target = if keep { self.vocal_balance } else { 0.0 };
        if let Some((shared, _, enabled)) = self.prepared_vocals(id) {
            *enabled = keep;
            shared.vocal_balance.set_target(target);
        }
    }

    /// 将首段投递到同一槽位，允许交叉过渡已开始但尚未完成
    /// @param id - 启动预读时的备用槽位标识
    /// @param segment - 下一曲音源上的绝对帧区间
    /// @returns 槽位仍在接收预读分片时为真
    pub fn push_prepared_vocal_segment(&mut self, id: &str, segment: VocalSegment) -> bool {
        if self.vocal_balance == 0.0 {
            return false;
        }
        let Some((shared, start, true)) = self.prepared_vocals(id) else {
            return false;
        };
        let rendered = shared.vocal_balance.rendered_position(shared.sample_rate());
        let origin = shared.vocal_balance.source_origin(start);
        // CUE 起点可能紧邻分片末端，首片已完全渲染也要允许预读下一片
        let end = segment.start + (segment.vocals.len() / 2) as i64;
        if end as f64 <= (origin + rendered) * f64::from(MODEL_RATE) {
            return true;
        }
        shared.vocal_balance.prepare(shared.sample_rate());
        shared.vocal_balance.push(segment, start, rendered)
    }

    /// 获取已提交会话的音源与绝对源时间，加载或定位途中没有可分析会话
    /// @returns 代次、源时间与实际音源
    pub fn vocal_balance_position(&self) -> Option<(u64, f64, &str)> {
        let shared = self.shared.as_ref()?;
        Some((
            self.playback_generation(),
            shared.vocal_balance.source_origin(self.seek_base) + shared.consumed_position(),
            self.current_source()?,
        ))
    }

    /// 校验加载代次并将绝对源帧投递到本次解码会话
    /// @param generation - 分析开始时的播放代次
    /// @param segment - 从源文件起点计帧的人声分片
    /// @returns 当前会话接收数据时为真
    pub fn push_vocal_segment(&self, generation: u64, segment: VocalSegment) -> bool {
        let Some(shared) = &self.shared else {
            return false;
        };
        if self.vocal_balance == 0.0 || !self.is_load_token_current(generation) {
            return false;
        }
        shared.vocal_balance.prepare(shared.sample_rate());
        let position = if self.state == PlayerState::Playing {
            shared.vocal_balance.rendered_position(shared.sample_rate())
        } else {
            shared.consumed_position()
        };
        shared.vocal_balance.push(segment, self.seek_base, position)
    }
}
