use anyhow::{ensure, Context, Result};
use half::f16;
use onnx_protobuf::{tensor_proto::DataType, Message, ModelProto};
use ort::{ep, session::Session, value::Tensor};
use rustfft::{num_complex::Complex32, Fft, FftPlanner};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::Path,
    sync::Arc,
};

const FFT: usize = 6144;
const HOP: usize = 1024;
const BINS: usize = 2048;
const STEPS: usize = 256;
const PAD: usize = FFT / 2 + 4096;
const LIMIT: usize = (STEPS - 1) * HOP - 8192;
const PLANE: usize = BINS * STEPS;
const SHAPE: [usize; 4] = [1, 4, BINS, STEPS];

/// 将固定 MDX 图的浮点权重和输入输出统一为半精度，保留磁盘原件供 CPU 回退
/// @param path - 已通过摘要检查的原始模型
/// @returns 可直接创建会话的半精度模型
fn half_model(path: &Path) -> Result<Vec<u8>> {
    let mut model = ModelProto::parse_from_bytes(&fs::read(path)?)?;
    let graph = model.graph.as_mut().context("缺少 MDX 图")?;
    for tensor in &mut graph.initializer {
        ensure!(
            tensor.data_type == DataType::FLOAT as i32 && !tensor.raw_data.is_empty(),
            "MDX 权重格式不符"
        );
        tensor.raw_data = tensor
            .raw_data
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|v| f16::from_f32(f32::from_le_bytes(*v)).to_le_bytes())
            .collect();
        tensor.data_type = DataType::FLOAT16 as i32;
    }
    for port in graph.input.iter_mut().chain(&mut graph.output) {
        let ty = port
            .type_
            .as_mut()
            .context("缺少 MDX 接口类型")?
            .mut_tensor_type();
        ty.elem_type = DataType::FLOAT16 as i32;
        ty.shape.mut_or_insert_default().dim[0].set_dim_value(1);
    }
    Ok(model.write_to_bytes()?)
}

/// 按平台创建推理会话，禁用空转和内存池以降低间歇推理的常驻开销
/// @param path - 原始模型路径
/// @param accelerated - 是否启用平台加速和半精度
/// @returns 初始化完成的会话
fn session(path: &Path, accelerated: bool) -> Result<Session> {
    let mut providers = Vec::new();
    if accelerated {
        #[cfg(windows)]
        providers.push(ep::DirectML::default().build().error_on_failure());
        #[cfg(target_os = "macos")]
        providers.push(
            ep::CoreML::default()
                .with_model_format(ep::coreml::ModelFormat::MLProgram)
                .build()
                .error_on_failure(),
        );
    }
    providers.push(ep::CPU::default().with_arena_allocator(false).build());
    let builder = Session::builder()?
        .with_intra_threads(4)?
        .with_memory_pattern(false)?
        .with_config_entry("session.intra_op.allow_spinning", "0")?
        .with_execution_providers(providers)?;
    if accelerated {
        Ok(builder.commit_from_memory(&half_model(path)?)?)
    } else {
        Ok(builder.commit_from_file(path)?)
    }
}

/// 在当前后端运行一次 MDX 预测，统一返回单精度复数频谱
/// @param session - 当前模型会话
/// @param spectrum - 双声道实部与虚部
/// @param accelerated - 会话是否使用半精度
/// @returns 按输入排列的人声频谱
fn predict(session: &mut Session, spectrum: &[f32], accelerated: bool) -> Result<Vec<f32>> {
    let input = if accelerated {
        Tensor::from_array((
            SHAPE,
            spectrum
                .iter()
                .copied()
                .map(f16::from_f32)
                .collect::<Vec<_>>(),
        ))?
        .upcast()
    } else {
        Tensor::from_array((SHAPE, spectrum.to_vec()))?.upcast()
    };
    let out = session.run(ort::inputs![input])?;
    let values = if accelerated {
        out[0]
            .try_extract_tensor::<f16>()?
            .1
            .iter()
            .map(|x| x.to_f32())
            .collect()
    } else {
        out[0].try_extract_tensor::<f32>()?.1.to_vec()
    };
    ensure!(
        values.len() == 4 * PLANE && values.iter().all(|x| x.is_finite()),
        "MDX 输出无效"
    );
    Ok(values)
}

/// 共用频谱变换计划与窗函数，正变换补零，逆变换补齐共轭频率并重叠相加
/// @param fft - 当前方向的变换计划
/// @param window - 周期 Hann 窗
/// @param pcm - 交错立体声输入或人声输出
/// @param spectrum - MDX 的四通道频谱
fn transform(fft: &Arc<dyn Fft<f32>>, window: &[f32], pcm: &mut [f32], spectrum: &mut [f32]) {
    let mut buf = vec![Complex32::default(); FFT];
    let mut scratch = vec![Complex32::default(); fft.get_inplace_scratch_len()];
    for ch in 0..2 {
        for t in 0..STEPS {
            let base = 2 * ch * PLANE + t;
            let start = t * HOP;
            if fft.fft_direction() == rustfft::FftDirection::Forward {
                for (i, v) in buf.iter_mut().enumerate() {
                    let frame = (start + i).wrapping_sub(PAD);
                    v.re = if frame < pcm.len() / 2 {
                        pcm[frame * 2 + ch] * window[i]
                    } else {
                        0.
                    };
                    v.im = 0.;
                }
                fft.process_with_scratch(&mut buf, &mut scratch);
                for (k, v) in buf[..BINS].iter().enumerate() {
                    let index = base + k * STEPS;
                    spectrum[index] = v.re;
                    spectrum[index + PLANE] = v.im;
                }
            } else {
                buf.fill(Complex32::default());
                for k in 0..BINS {
                    let index = base + k * STEPS;
                    buf[k] = Complex32::new(spectrum[index], spectrum[index + PLANE]);
                    if k != 0 {
                        buf[FFT - k] = buf[k].conj();
                    }
                }
                fft.process_with_scratch(&mut buf, &mut scratch);
                // 六倍重叠的 Hann 窗平方和为 2.25，1.035 为该模型的人声补偿
                for (i, v) in buf.iter().enumerate() {
                    let frame = (start + i).wrapping_sub(PAD);
                    if frame < pcm.len() / 2 {
                        pcm[frame * 2 + ch] += v.re * window[i] * (1.035 / FFT as f32 / 2.25);
                    }
                }
            }
        }
    }
}

/// 加载独立运行库，按帧数前缀接收立体声窗口并返回等长人声
fn main() -> Result<()> {
    let root = env::args_os().nth(1).context("缺少人声分离目录")?;
    let root = Path::new(&root);
    let library = if cfg!(windows) {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.1.23.2.dylib"
    } else {
        "libonnxruntime.so.1"
    };
    ort::init_from(root.join(library))?
        .with_telemetry(false)
        .commit();
    let path = root.join("UVR_MDXNET_9482.onnx");
    let mut accelerated = cfg!(any(windows, target_os = "macos"));
    let mut engine = session(&path, accelerated).or_else(|err| {
        if !accelerated {
            return Err(err);
        }
        eprintln!("加速初始化失败，改用 CPU: {err}");
        accelerated = false;
        session(&path, false)
    })?;
    let mut planner = FftPlanner::new();
    let forward = planner.plan_fft_forward(FFT);
    let inverse = planner.plan_fft_inverse(FFT);
    let window: Vec<_> = (0..FFT)
        .map(|i| 0.5 - 0.5 * (i as f32 * std::f32::consts::TAU / FFT as f32).cos())
        .collect();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut header = [0; 4];
    while input.read_exact(&mut header).is_ok() {
        let frames = u32::from_le_bytes(header) as usize;
        ensure!((1..=LIMIT).contains(&frames), "无效窗口长度");
        let mut bytes = vec![0; frames * 8];
        input.read_exact(&mut bytes)?;
        let mut pcm: Vec<_> = bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|v| f32::from_le_bytes(*v))
            .collect();
        let mut spectrum = vec![0.; PLANE * 4];
        transform(&forward, &window, &mut pcm, &mut spectrum);
        let mut prediction = match predict(&mut engine, &spectrum, accelerated) {
            Err(error) if accelerated => {
                eprintln!("加速推理失败，改用 CPU: {error}");
                accelerated = false;
                drop(engine);
                engine = session(&path, false)?;
                predict(&mut engine, &spectrum, false)?
            }
            result => result?,
        };
        pcm.fill(0.);
        transform(&inverse, &window, &mut pcm, &mut prediction);
        for (dst, v) in bytes.as_chunks_mut::<4>().0.iter_mut().zip(pcm) {
            *dst = v.to_le_bytes();
        }
        output.write_all(&bytes)?;
        output.flush()?;
    }
    Ok(())
}
