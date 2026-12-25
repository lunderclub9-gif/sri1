package dz.revetement.companion.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dz.revetement.companion.R

/**
 * Shared NOIR IMPÉRIAL design system for REVÊTEMENT Android ERP.
 * Uses lightweight layered gradients and hairline borders instead of
 * expensive blur passes so mid-range and field phones stay at 60 fps.
 */
@Composable
internal fun rvtInputColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = RvtAccentText,
    unfocusedBorderColor = RvtBorder,
    focusedContainerColor = Color(0xFF140E1A),
    unfocusedContainerColor = Color(0xFF100C15),
    disabledContainerColor = Color(0xFF0E0B12),
    focusedLabelColor = RvtAccentText,
    unfocusedLabelColor = RvtTextSecondary,
    focusedPlaceholderColor = RvtTextSecondary.copy(alpha = 0.65f),
    unfocusedPlaceholderColor = RvtTextSecondary.copy(alpha = 0.55f),
    cursorColor = RvtAccentText,
    focusedTextColor = RvtTextPrimary,
    unfocusedTextColor = RvtTextPrimary,
    disabledTextColor = RvtTextSecondary
)

@Composable
internal fun AmbientBackdrop(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit
) {
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(RvtCanvas)
            .drawBehind {
                // Soft top-left burgundy-magenta studio light
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0x52A21F56), Color(0x1C6E153B), Color.Transparent),
                        center = Offset(size.width * 0.14f, size.height * 0.04f),
                        radius = size.maxDimension * 0.52f
                    ),
                    radius = size.maxDimension * 0.52f,
                    center = Offset(size.width * 0.14f, size.height * 0.04f)
                )
                // Subtle right-side plum-gold depth glow
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0x2E731A44), Color(0x0FD9B87E), Color.Transparent),
                        center = Offset(size.width * 0.92f, size.height * 0.34f),
                        radius = size.maxDimension * 0.42f
                    ),
                    radius = size.maxDimension * 0.42f,
                    center = Offset(size.width * 0.92f, size.height * 0.34f)
                )
                // Gentle bottom anchor warmth
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0x245B102E), Color.Transparent),
                        center = Offset(size.width * 0.5f, size.height * 1.02f),
                        radius = size.maxDimension * 0.45f
                    ),
                    radius = size.maxDimension * 0.45f,
                    center = Offset(size.width * 0.5f, size.height * 1.02f)
                )
            },
        content = content
    )
}

@Composable
internal fun GlassCard(
    modifier: Modifier = Modifier,
    elevated: Boolean = false,
    accentBorder: Boolean = false,
    shapeRadius: Dp = 20.dp,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val shape = RoundedCornerShape(shapeRadius)
    val surfaceBrush = if (elevated) {
        Brush.verticalGradient(listOf(Color(0xFF281C2E), Color(0xFF1A1320)))
    } else {
        Brush.verticalGradient(listOf(Color(0xFF1B1422), Color(0xFF130F18)))
    }
    val borderBrush = when {
        accentBorder -> Brush.linearGradient(
            listOf(RvtAccentBright.copy(alpha = 0.72f), RvtAccent.copy(alpha = 0.28f), RvtGold.copy(alpha = 0.25f))
        )
        elevated -> Brush.linearGradient(
            listOf(Color(0x66C77A9B), RvtBorder.copy(alpha = 0.85f), Color(0x22362435))
        )
        else -> Brush.linearGradient(
            listOf(Color(0x40A66C87), RvtBorder.copy(alpha = 0.72f), Color(0x18362435))
        )
    }
    val baseModifier = modifier
        .fillMaxWidth()
        .clip(shape)
        .background(surfaceBrush, shape)
        .border(BorderStroke(1.dp, borderBrush), shape)
        .let { if (onClick != null) it.clickable(onClick = onClick) else it }

    Column(modifier = baseModifier, content = content)
}

@Composable
internal fun GradientPrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    height: Dp = 50.dp,
    @DrawableRes leadingIcon: Int? = null
) {
    val shape = RoundedCornerShape(14.dp)
    val bgBrush = if (enabled) {
        Brush.horizontalGradient(listOf(RvtAccentBright, RvtAccent, Color(0xFF7D1640)))
    } else {
        Brush.horizontalGradient(listOf(RvtBorder.copy(alpha = 0.55f), RvtBorder.copy(alpha = 0.4f)))
    }
    val borderBrush = if (enabled) {
        Brush.verticalGradient(listOf(Color(0x55FFD2E4), Color.Transparent))
    } else {
        Brush.verticalGradient(listOf(RvtBorder.copy(alpha = 0.4f), Color.Transparent))
    }
    Box(
        modifier = modifier
            .height(height)
            .clip(shape)
            .background(bgBrush, shape)
            .border(1.dp, borderBrush, shape)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            if (leadingIcon != null) {
                Icon(
                    painter = painterResource(id = leadingIcon),
                    contentDescription = null,
                    tint = if (enabled) RvtTextPrimary else RvtTextSecondary,
                    modifier = Modifier.size(18.dp)
                )
            }
            Text(
                text = text,
                color = if (enabled) RvtTextPrimary else RvtTextSecondary,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
                letterSpacing = 0.2.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
internal fun BrandPillBadge(label: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        color = RvtAccentSoft,
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, RvtAccentBright.copy(alpha = 0.42f))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(RvtAccentText)
            )
            Text(
                label.uppercase(),
                color = RvtAccentText,
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.2.sp
            )
        }
    }
}

@Composable
internal fun UserInitialsAvatar(
    name: String,
    size: Dp = 42.dp,
    onClick: (() -> Unit)? = null
) {
    val initials = name.trim()
        .split(Regex("\\s+"))
        .filter { it.isNotBlank() }
        .take(2)
        .joinToString("") { it.take(1).uppercase() }
        .ifBlank { "RV" }

    val base = Modifier
        .size(size)
        .clip(CircleShape)
        .background(
            Brush.linearGradient(listOf(Color(0xFF4A1931), Color(0xFF231625)))
        )
        .border(
            1.5.dp,
            Brush.linearGradient(listOf(RvtAccentText.copy(alpha = 0.72f), RvtGold.copy(alpha = 0.5f))),
            CircleShape
        )
        .let { if (onClick != null) it.clickable(onClick = onClick) else it }

    Box(modifier = base, contentAlignment = Alignment.Center) {
        Text(
            text = initials,
            color = RvtTextPrimary,
            fontSize = (size.value * 0.34f).sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.4.sp
        )
    }
}

@Composable
internal fun AccentIconBox(
    @DrawableRes iconRes: Int,
    tint: Color = RvtAccentText,
    size: Dp = 42.dp,
    iconSize: Dp = 20.dp,
    cornerRadius: Dp = 13.dp
) {
    Box(
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(cornerRadius))
            .background(
                Brush.linearGradient(
                    listOf(tint.copy(alpha = 0.22f), tint.copy(alpha = 0.08f))
                )
            )
            .border(1.dp, tint.copy(alpha = 0.32f), RoundedCornerShape(cornerRadius)),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            painter = painterResource(id = iconRes),
            contentDescription = null,
            tint = tint,
            modifier = Modifier.size(iconSize)
        )
    }
}

@Composable
internal fun ProgressRingIndicator(
    percent: Int,
    modifier: Modifier = Modifier,
    size: Dp = 64.dp,
    strokeWidth: Dp = 6.dp,
    accentStart: Color = RvtAccentBright,
    accentEnd: Color = RvtGold
) {
    val clamped = percent.coerceIn(0, 100)
    Box(modifier = modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val strokePx = strokeWidth.toPx()
            val inset = strokePx / 2f
            val arcSize = Size(this.size.width - strokePx, this.size.height - strokePx)
            drawArc(
                color = Color(0x33F3A2C4),
                startAngle = -90f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = Offset(inset, inset),
                size = arcSize,
                style = Stroke(width = strokePx, cap = StrokeCap.Round)
            )
            drawArc(
                brush = Brush.sweepGradient(listOf(accentStart, accentEnd, accentStart)),
                startAngle = -90f,
                sweepAngle = 360f * (clamped / 100f),
                useCenter = false,
                topLeft = Offset(inset, inset),
                size = arcSize,
                style = Stroke(width = strokePx, cap = StrokeCap.Round)
            )
        }
        Text(
            text = "$clamped%",
            color = RvtTextPrimary,
            fontSize = (size.value * 0.24f).sp,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.labelLarge.copy(fontFeatureSettings = "tnum")
        )
    }
}

@Composable
internal fun GradientProgressBar(
    percent: Int,
    modifier: Modifier = Modifier,
    height: Dp = 7.dp,
    startColor: Color = RvtAccentBright,
    endColor: Color = RvtGold
) {
    val fraction = percent.coerceIn(0, 100) / 100f
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(50))
            .background(Color(0xFF2B2030))
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth(fraction)
                .fillMaxHeight()
                .clip(RoundedCornerShape(50))
                .background(Brush.horizontalGradient(listOf(startColor, endColor)))
        )
    }
}

@Composable
internal fun SectionHeader(
    eyebrow: String,
    title: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.Bottom
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.weight(1f)) {
            Text(
                eyebrow.uppercase(),
                color = RvtAccentText,
                fontSize = 9.5.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.6.sp
            )
            Text(
                title,
                color = RvtTextPrimary,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.25).sp
            )
            Box(
                Modifier
                    .width(42.dp)
                    .height(2.dp)
                    .clip(RoundedCornerShape(2.dp))
                    .background(Brush.horizontalGradient(listOf(RvtAccentBright, RvtGold.copy(alpha = 0.25f))))
            )
        }
        if (actionLabel != null && onAction != null) {
            TextButton(
                onClick = onAction,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
            ) {
                Text(actionLabel, color = RvtAccentText, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                Icon(
                    painter = painterResource(id = R.drawable.ic_chevron_right),
                    contentDescription = null,
                    tint = RvtAccentText,
                    modifier = Modifier.size(16.dp)
                )
            }
        }
    }
}

@Composable
internal fun ModuleTopBar(
    groupLabel: String,
    title: String,
    onBack: () -> Unit,
    onRefresh: (() -> Unit)? = null,
    onAdd: (() -> Unit)? = null,
    addLabel: String = "Ajouter"
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.weight(1f)
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF1D1524))
                        .border(1.dp, RvtBorder.copy(alpha = 0.9f), RoundedCornerShape(12.dp))
                        .clickable(onClick = onBack),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_back),
                        contentDescription = "Retour",
                        tint = RvtTextPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        groupLabel.uppercase(),
                        color = RvtAccentText,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 1.4.sp
                    )
                    Text(
                        title,
                        color = RvtTextPrimary,
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                if (onAdd != null) {
                    GradientPrimaryButton(
                        text = addLabel,
                        onClick = onAdd,
                        height = 36.dp,
                        leadingIcon = R.drawable.ic_plus
                    )
                }
                if (onRefresh != null) {
                    Box(
                        modifier = Modifier
                            .size(36.dp)
                            .clip(RoundedCornerShape(11.dp))
                            .background(Color(0xFF1D1524))
                            .border(1.dp, RvtBorder.copy(alpha = 0.85f), RoundedCornerShape(11.dp))
                            .clickable(onClick = onRefresh),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            painter = painterResource(id = R.drawable.ic_sync),
                            contentDescription = "Actualiser",
                            tint = RvtAccentText,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(
                    Brush.horizontalGradient(
                        listOf(RvtAccentBright.copy(alpha = 0.6f), RvtBorder.copy(alpha = 0.45f), Color.Transparent)
                    )
                )
        )
    }
}

@Composable
internal fun ModuleSearchField(
    query: String,
    onQueryChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier
) {
    OutlinedTextField(
        value = query,
        onValueChange = onQueryChange,
        modifier = modifier.fillMaxWidth(),
        singleLine = true,
        shape = RoundedCornerShape(15.dp),
        placeholder = { Text(placeholder, fontSize = 13.sp) },
        leadingIcon = {
            Icon(
                painter = painterResource(id = R.drawable.ic_search),
                contentDescription = null,
                tint = RvtTextSecondary,
                modifier = Modifier.size(18.dp)
            )
        },
        trailingIcon = {
            if (query.isNotBlank()) {
                IconButton(onClick = { onQueryChange("") }) {
                    Icon(
                        painter = painterResource(id = R.drawable.ic_close),
                        contentDescription = "Effacer la recherche",
                        tint = RvtAccentText,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        },
        colors = rvtInputColors()
    )
}

@Composable
internal fun ModuleFilterChips(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit
) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(options, key = { it.first }) { (key, label) ->
            val isSelected = selected == key
            FilterChip(
                selected = isSelected,
                onClick = { onSelect(key) },
                label = {
                    Text(
                        label,
                        fontSize = 11.5.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium
                    )
                },
                shape = RoundedCornerShape(12.dp),
                colors = FilterChipDefaults.filterChipColors(
                    containerColor = Color(0xFF140F1A),
                    selectedContainerColor = RvtAccentSoft,
                    selectedLabelColor = RvtAccentText,
                    labelColor = RvtTextSecondary
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = isSelected,
                    borderColor = RvtBorder.copy(alpha = 0.8f),
                    selectedBorderColor = RvtAccentBright.copy(alpha = 0.8f)
                )
            )
        }
    }
}

@Composable
internal fun StatusBadge(label: String, color: Color) {
    Surface(
        color = color.copy(alpha = 0.14f),
        shape = RoundedCornerShape(50),
        border = BorderStroke(1.dp, color.copy(alpha = 0.36f))
    ) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.5.dp),
            color = color,
            fontSize = 10.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1
        )
    }
}

@Composable
internal fun KpiMiniTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    valueColor: Color = RvtTextPrimary
) {
    GlassCard(modifier = modifier, elevated = true, shapeRadius = 16.dp) {
        Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(
                Modifier
                    .width(22.dp)
                    .height(2.5.dp)
                    .clip(RoundedCornerShape(4.dp))
                    .background(Brush.horizontalGradient(listOf(valueColor, valueColor.copy(alpha = 0.15f))))
            )
            Text(label, color = RvtTextSecondary, fontSize = 10.5.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                value,
                color = valueColor,
                fontSize = 15.5.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum")
            )
        }
    }
}

@Composable
internal fun LoadingStateBox() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 36.dp),
        contentAlignment = Alignment.Center
    ) {
        CircularProgressIndicator(color = RvtAccentText, strokeWidth = 2.5.dp, modifier = Modifier.size(28.dp))
    }
}

@Composable
internal fun AccentStripeCard(
    stripeColor: Color,
    modifier: Modifier = Modifier,
    elevated: Boolean = false,
    accentBorder: Boolean = false,
    shapeRadius: Dp = 18.dp,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    GlassCard(
        modifier = modifier,
        elevated = elevated,
        accentBorder = accentBorder,
        shapeRadius = shapeRadius,
        onClick = onClick
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min)
        ) {
            Box(
                modifier = Modifier
                    .width(4.dp)
                    .fillMaxHeight()
                    .background(
                        Brush.verticalGradient(
                            listOf(stripeColor, stripeColor.copy(alpha = 0.45f))
                        )
                    )
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(15.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
                content = content
            )
        }
    }
}

@Composable
internal fun FormDialogShell(
    title: String,
    subtitle: String? = null,
    confirmLabel: String,
    confirmEnabled: Boolean,
    busy: Boolean = false,
    destructive: Boolean = false,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit
) {
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = RvtNav,
        shape = RoundedCornerShape(22.dp),
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, color = RvtTextPrimary, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                if (!subtitle.isNullOrBlank()) {
                    Text(subtitle, color = RvtTextSecondary, fontSize = 12.sp)
                }
                Box(
                    modifier = Modifier
                        .padding(top = 4.dp)
                        .width(48.dp)
                        .height(2.dp)
                        .clip(RoundedCornerShape(2.dp))
                        .background(
                            Brush.horizontalGradient(
                                listOf(if (destructive) RvtDanger else RvtAccentBright, RvtGold.copy(alpha = 0.25f))
                            )
                        )
                )
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 420.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                content = content
            )
        },
        confirmButton = {
            Button(
                enabled = confirmEnabled && !busy,
                onClick = onConfirm,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (destructive) RvtDanger else RvtAccent,
                    contentColor = if (destructive) Color(0xFF1D070A) else RvtTextPrimary
                )
            ) {
                Text(confirmLabel, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text("Annuler", color = RvtTextSecondary)
            }
        }
    )
}

@Composable
internal fun CashflowMiniChart(
    labels: List<String>,
    revenues: List<Long>,
    expenses: List<Long>,
    modifier: Modifier = Modifier
) {
    val maxVal = maxOf(
        revenues.maxOrNull() ?: 0L,
        expenses.maxOrNull() ?: 0L,
        1L
    ).toFloat()

    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(9.dp).clip(CircleShape).background(RvtSuccess))
                Text("Revenus", color = RvtTextSecondary, fontSize = 11.sp)
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.size(9.dp).clip(CircleShape).background(RvtAccentBright))
                Text("Dépenses", color = RvtTextSecondary, fontSize = 11.sp)
            }
        }
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(148.dp)
        ) {
            val count = labels.size.coerceAtLeast(1)
            val slotW = size.width / count
            val barW = (slotW * 0.28f).coerceIn(8f, 26f)
            val gap = (barW * 0.35f).coerceAtLeast(4f)
            val chartH = size.height - 8f

            // Subtle baseline & mid gridlines
            listOf(0.25f, 0.5f, 0.75f, 1f).forEach { frac ->
                val y = chartH * frac
                drawLine(
                    color = Color(0x28B7A5B1),
                    start = Offset(0f, y),
                    end = Offset(size.width, y),
                    strokeWidth = 1f
                )
            }

            for (i in 0 until labels.size) {
                val rev = revenues.getOrElse(i) { 0L }.coerceAtLeast(0L).toFloat()
                val exp = expenses.getOrElse(i) { 0L }.coerceAtLeast(0L).toFloat()
                val centerX = slotW * i + slotW / 2f

                val revH = (rev / maxVal) * (chartH - 6f)
                val expH = (exp / maxVal) * (chartH - 6f)

                if (revH > 0f) {
                    drawRoundRect(
                        brush = Brush.verticalGradient(listOf(RvtSuccess, RvtSuccess.copy(alpha = 0.45f))),
                        topLeft = Offset(centerX - barW - gap / 2f, chartH - revH),
                        size = Size(barW, revH),
                        cornerRadius = CornerRadius(6f, 6f)
                    )
                }
                if (expH > 0f) {
                    drawRoundRect(
                        brush = Brush.verticalGradient(listOf(RvtAccentBright, RvtAccent.copy(alpha = 0.45f))),
                        topLeft = Offset(centerX + gap / 2f, chartH - expH),
                        size = Size(barW, expH),
                        cornerRadius = CornerRadius(6f, 6f)
                    )
                }
            }
        }
        Row(modifier = Modifier.fillMaxWidth()) {
            labels.forEach { label ->
                Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    Text(
                        label.takeLast(5),
                        color = RvtTextSecondary,
                        fontSize = 10.sp,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

@Composable
internal fun EmptyStateCard(
    title: String,
    subtitle: String,
    @DrawableRes iconRes: Int? = null
) {
    GlassCard(shapeRadius = 18.dp) {
        Row(
            modifier = Modifier.padding(18.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            if (iconRes != null) {
                AccentIconBox(
                    iconRes = iconRes,
                    tint = RvtAccentText,
                    size = 44.dp,
                    iconSize = 20.dp,
                    cornerRadius = 13.dp
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.weight(1f)) {
                Text(title, color = RvtTextPrimary, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Text(subtitle, color = RvtTextSecondary, fontSize = 12.sp, lineHeight = 17.sp)
            }
        }
    }
}

@Composable
internal fun ErrorStateCard(message: String, onRetry: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color(0xFF281018)),
        border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.5f))
    ) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(
                    painter = painterResource(id = R.drawable.ic_warning),
                    contentDescription = null,
                    tint = RvtDanger,
                    modifier = Modifier.size(18.dp)
                )
                Text(message, color = RvtTextPrimary, fontSize = 12.5.sp, modifier = Modifier.weight(1f))
            }
            OutlinedButton(
                onClick = onRetry,
                shape = RoundedCornerShape(11.dp),
                border = BorderStroke(1.dp, RvtDanger.copy(alpha = 0.5f))
            ) {
                Text("Réessayer", color = RvtTextPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
internal fun ConfirmDeleteDialog(
    title: String,
    description: String,
    busy: Boolean,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = RvtNav,
        shape = RoundedCornerShape(22.dp),
        title = { Text(title, color = RvtTextPrimary, fontWeight = FontWeight.Bold) },
        text = { Text(description, color = RvtTextSecondary, style = MaterialTheme.typography.bodySmall) },
        confirmButton = {
            Button(
                enabled = !busy,
                onClick = onConfirm,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = RvtDanger, contentColor = Color(0xFF1D070A))
            ) {
                Text(if (busy) "Suppression…" else "Supprimer", fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = {
            TextButton(enabled = !busy, onClick = onDismiss) {
                Text("Annuler", color = RvtTextSecondary)
            }
        }
    )
}
