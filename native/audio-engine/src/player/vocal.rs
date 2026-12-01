use crate::decoder::vocal_balance::VocalSegment;

use super::{InnerPlayer, PlayerState};

impl InnerPlayer {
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
        if let Some(ready) = &self.preload.ready {
            ready.shared.vocal_balance.set_target(balance);
        }
        if let Some(transition) = &self.transition_dsp {
            transition.shared.vocal_balance.set_target(balance);
        }
    }

    /// 获取最新偏向供异步准备中的下一曲继承
    /// @returns 当前用户设置的目标偏向
    pub fn vocal_balance(&self) -> f32 {
        self.vocal_balance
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
